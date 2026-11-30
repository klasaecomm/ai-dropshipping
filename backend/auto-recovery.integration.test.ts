// Jedna polityka automatycznego wznawiania (auto-recovery.ts) na prawdziwym PostgreSQL: termin w wierszu sesji,
// odstępy ok. 1, 5 i 20 minut, najwyżej 3 próby, trwałe porażki i nieznany koszt bez ponawiania, kopie bez pętli.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { baza, closeDb, initDb } from './db';
import { cancelSession, recoverStale } from './workflow';
import * as copyRetry from './copy-retry';
import { translationItems } from './own-translations';
import { productMarkets } from './product-list';
import { REFERENCE_FIRST_POLICY, SKU_GALLERY_POLICY } from './copy-video-direct';
import { COPY_COUNTERPARTS } from './copy-counterparts';
import { productMarketView } from './product-market-fill';

const enabled=!!process.env.TEST_DATABASE_URL;
const searchId='00000000-0000-4000-8000-0000000000d3';
let n=0;
async function product(){
 n++;const id=randomUUID();
 await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,$3,'Lampa','l',$4,$5,'https://example.com/l','',30,'Src','{}','P','R','R','N')",[id,searchId,9000+n,`ar${n}`,`example.com/ar${n}`]);
 return id;
}
async function failed(o:{stage?:string;status?:string;error?:string|null;result?:any;reserved?:number;retries?:number;minutesAgo?:number;input?:any}={}){
 const p=await product();
 return (await baza().query(`INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,error,message,result,step,max_steps,budget_usd,reserved_usd,deadline_at,finished_at,auto_retries)
  VALUES($1,$2,$3,'t','t',$4,$5,$6,COALESCE($6,'Zapisano wynik częściowy.'),$7,2,24,12,$8,now()-interval '20 minutes',now()-make_interval(mins=>$9::int),$10) RETURNING id`,
  [randomUUID(),p,o.stage??'supplier',o.input??{},o.status??'failed',o.error===undefined?'fetch failed':o.error,o.result??null,o.reserved??0.5,o.minutesAgo??0,o.retries??0])).rows[0].id as string;
}
const row=async(id:string)=>(await baza().query(`SELECT status,auto_retries,message,next_auto_retry_at IS NOT NULL AS scheduled,EXTRACT(EPOCH FROM next_auto_retry_at-finished_at)::int AS wait,
 auto_recovery->>'klasa' AS klasa,auto_recovery->>'komunikat' AS komunikat,provider_retry_at FROM app_sessions WHERE id=$1`,[id])).rows[0];
const due=(id:string)=>baza().query("UPDATE app_sessions SET next_auto_retry_at=now()-interval '1 second' WHERE id=$1",[id]);
// Wznowiona sesja znów pada tym samym błędem (bez pracy w tle: wznowienie tylko kolejkuje).
const failAgain=(id:string,error:string)=>baza().query("UPDATE app_sessions SET status='failed',error=$2,message=$2,finished_at=now() WHERE id=$1",[id,error]);

describe.skipIf(!enabled)('auto-recovery: jedna polityka wznawiania',()=>{
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
 beforeEach(async()=>{
  await baza().query('TRUNCATE app_calls,app_assets,app_sessions,ai_product_search_results,ai_product_search_sessions CASCADE');
  await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
 });
 afterEach(()=>{vi.restoreAllMocks();});
 afterAll(async()=>{await closeDb();});

 it.each([
  ['Sesja nie jest aktywna.','etap przekroczył limit czasu'],
  ["Nie powstały argumenty reklamowe. Argumenty pomysłów: Odpowiedź agenta nie zawiera poprawnych danych wymaganych do oceny.",'AI oddało niepełną odpowiedź'],
  ['All credentials for model gpt-6.1-sol are cooling down (last error: usage_limit_reached: The usage limit has been reached)','chwilowy limit zapytań u dostawcy'],
  ['Środowisko wykonawcze nieosiągalne (/sessions): fetch failed','usługa była chwilowo niedostępna'],
  ['AI chwilowo nie przyjmuje zleceń (krok „Marka”: Środowisko wykonawcze HTTP 503). Nic nie zlecono ani nie naliczono.','AI chwilowo nie przyjmowało zleceń'],
  ['fetch failed','odpowiedź AI urwała się w trakcie'],
 ])('chwilowa porażka „%s”: ok. 1, 5 i 20 minut, wznowienie jak „Wznów”, po 3 próbach koniec',async(error,powod)=>{
  const id=await failed({error});
  for(const [proba,wait] of [[1,60],[2,300],[3,1200]] as const){
   await recoverStale();
   expect(await row(id)).toMatchObject({status:'failed',scheduled:true,wait,klasa:'transient',auto_retries:proba-1});
   await due(id);await recoverStale();
   expect(await row(id)).toMatchObject({status:'queued',scheduled:false,auto_retries:proba,message:`Ponawiam automatycznie (próba ${proba}/3): ${powod}.`});
   await failAgain(id,error);
  }
  await recoverStale();
  const last=await row(id);
  expect(last).toMatchObject({status:'failed',scheduled:false,klasa:'exhausted',auto_retries:3});
  expect(last.komunikat).toContain('3 automatyczne próby bez skutku');
  // Kolejne przebiegi nic już nie zmieniają.
  await recoverStale();await recoverStale();expect(await row(id)).toMatchObject({status:'failed',scheduled:false,auto_retries:3});
 });

 it('trwałe porażki nie są ponawiane i dostają krótki komunikat dla operatorki',async()=>{
  const refusal=await failed({stage:'own',error:'Nie powstał brief reklamowy. AI odmówiło: Nie mogę przygotować briefu reklamowego promującego fajkę wodną.'});
  const competitor=await failed({stage:'ads',error:'Brakuje marki konkurencji: wpisz w zakładce „Reklamy konkurencji” nazwę marki albo link do jej sklepu lub reklamy w GetHookd.'});
  const budget=await failed({error:'fetch failed',reserved:12});
  const unknown=await failed({error:'Zupełnie nowy błąd'});
  await recoverStale();
  for(const id of [refusal,competitor,budget,unknown])expect(await row(id)).toMatchObject({status:'failed',scheduled:false,klasa:'permanent',auto_retries:0});
  expect((await row(refusal)).komunikat).toContain('AI odmawia');
  expect((await row(competitor)).komunikat).toContain('markę konkurencji');
  expect((await row(budget)).komunikat).toContain('Zwiększ limit o 10 USD');
  expect((await row(unknown)).komunikat).toBeNull();
  // Nowa ocena zapisuje swoją wersję — trwała ocena bez komunikatu nie wraca do ponownej oceny w każdym przebiegu.
  expect((await baza().query("SELECT auto_recovery->>'ocena' AS ocena FROM app_sessions WHERE id=$1",[unknown])).rows[0].ocena).toBe('2');
 });

 it('nieznany wynik płatnej operacji blokuje; po rozliczeniu panel ponawia sam',async()=>{
  const id=await failed({status:'interrupted',error:'fetch failed',minutesAgo:5});
  const op=(await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,reserved_usd,error,finished_at) VALUES($1,'generate_image','g1','{}',true,'uncertain',0.2,'fetch failed',now()-interval '5 minutes') RETURNING id",[id])).rows[0].id;
  await recoverStale();await recoverStale();
  expect(await row(id)).toMatchObject({status:'interrupted',scheduled:false,klasa:'unknown_paid',auto_retries:0});
  expect((await baza().query('SELECT status FROM app_calls WHERE id=$1',[op])).rows[0].status).toBe('uncertain');
  // Operatorka rozliczyła generowanie jako nieprzyjęte: zostaje zwykła zerwana odpowiedź — panel wznawia sam.
  await baza().query("UPDATE app_calls SET status='failed' WHERE id=$1",[op]);
  await recoverStale();
  expect(await row(id)).toMatchObject({status:'queued',auto_retries:1});
 });

 it('„Zatrzymaj” odwołuje zaplanowane ponowienie; nowsza wersja etapu też',async()=>{
  const stop=await failed({error:'fetch failed'});await recoverStale();expect((await row(stop)).scheduled).toBe(true);
  expect((await cancelSession(stop)).status).toBe('cancelled');expect(await row(stop)).toMatchObject({scheduled:false});
  const old=await failed({error:'fetch failed'});await recoverStale();expect((await row(old)).scheduled).toBe(true);
  const p=(await baza().query('SELECT product_id FROM app_sessions WHERE id=$1',[old])).rows[0].product_id;
  await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status) VALUES($1,$2,'supplier','t','t','{}','completed')",[randomUUID(),p]);
  await due(old);await recoverStale();
  expect(await row(old)).toMatchObject({status:'failed',scheduled:false,auto_retries:0});
 });

 it('kopia czekająca na kredyty z nierozliczonym zleceniem dostawcy: koniec pętli w dzienniku, bez odpytywania salda',async()=>{
  const id=await failed({stage:'creatives',status:'partial',error:null,minutesAgo:60*30,input:{options:{creative_flow:'copy_v1'}},result:{creatives:[],missing_requirements:['Reklama 1: brak kredytów']}});
  await baza().query("UPDATE app_sessions SET provider_retry_at=now()-interval '1 day',message='Dostawca czeka na kredyty. Kopia wznowi się automatycznie po doładowaniu.' WHERE id=$1",[id]);
  await baza().query("INSERT INTO app_calls(session_id,tool,fingerprint,arguments,paid,status,reserved_usd,provider_checkpoint) VALUES($1,'copy_provider','p1','{}',true,'uncertain',3,'{\"receipt_updated_at\":\"2026-10-09T13:45:26Z\"}')",[id]);
  const credits=vi.spyOn(copyRetry,'higgsfieldCredits').mockResolvedValue(1000);
  const log=vi.spyOn(console,'error').mockImplementation(()=>{});
  for(let i=0;i<5;i++)await recoverStale();
  const r=await row(id);
  expect(r.provider_retry_at).toBeNull();expect(r.status).toBe('partial');
  expect(r.message).toContain('Kopia czeka na rozliczenie zlecenia u dostawcy');
  expect(credits).not.toHaveBeenCalled();
  expect(log.mock.calls.filter(c=>String(c[0]).startsWith('[copy-credits-resume]'))).toHaveLength(1);
  expect(log.mock.calls.some(c=>/Trwa wywołanie lub jego wynik jest nieznany/.test(c.join(' ')))).toBe(false);
 });

 it('kopia z innym powodem odmowy wznowienia: następna próba za 10 minut, nie w każdym ticku',async()=>{
  const p=await product();
  await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,created_at) VALUES($1,$2,'creatives','t','t','{}','running',now()-interval '2 hours')",[randomUUID(),p]);
  const id=(await baza().query(`INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,step,max_steps,budget_usd,reserved_usd,finished_at,provider_retry_at)
   VALUES($1,$2,'creatives','t','t','{}','partial',1,32,40,1,now(),now()-interval '1 minute') RETURNING id`,[randomUUID(),p])).rows[0].id;
  vi.spyOn(copyRetry,'higgsfieldCredits').mockResolvedValue(1000);
  const log=vi.spyOn(console,'error').mockImplementation(()=>{});
  for(let i=0;i<4;i++)await recoverStale();
  const r=(await baza().query("SELECT status,provider_retry_at>now()+interval '9 minutes' AS later FROM app_sessions WHERE id=$1",[id])).rows[0];
  expect(r).toEqual({status:'partial',later:true});
  expect(log.mock.calls.filter(c=>String(c[0]).startsWith('[copy-credits-resume]'))).toHaveLength(1);
 });

 // „Własne” kraju z kreacjami bez środowiska wykonawczego nie mogą stać jako permanent z pustym powodem,
 // a kolejne prace kraju nie mogą odbierać im ponowień.
 const ENV='Środowisko wykonawcze nie potwierdziło modeli (Środowisko wykonawcze nieosiągalne (/capabilities): The operation was aborted due to timeout). Nie rozpoczęto generowania.';
 const LEGACY=(at:string)=>({for:at,klasa:'permanent',powod:'',szczegol:null,kategoria:null,komunikat:null,potwierdz:null});
 async function own(p:string,o:{market:string;status:string;group?:string;result?:any;error?:string|null;minutesAgo?:number;options?:any}){
  return (await baza().query(`INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,error,message,result,step,max_steps,budget_usd,reserved_usd,deadline_at,finished_at,market_id,created_at)
   VALUES($1,$2,'own','t','t',$3,$4,$5,COALESCE($5,'Zapisano wynik częściowy. Sprawdź wskazane braki.'),$6,0,500,38,0,now()+interval '1 hour',
    CASE WHEN $4 IN ('queued','running') THEN NULL ELSE now()-make_interval(mins=>$8::int) END,$7,now()-make_interval(mins=>$8::int+5)) RETURNING id`,
   [randomUUID(),p,{options:{...(o.group?{market_group:o.group}:{}),own:{job:'concepts',count:2},...o.options}},o.status,o.error??null,o.result??null,o.market,o.minutesAgo??0])).rows[0].id as string;
 }
 async function creative(p:string,session:string,numer:number,status:string,error:string|null){
  const c=(await baza().query("INSERT INTO own_concepts(product_id,session_id,numer,source) VALUES($1,$2,$3,'research') RETURNING id",[p,session,numer])).rows[0].id;
  await baza().query('INSERT INTO own_creatives(product_id,concept_id,session_id,numer,status,error) VALUES($1,$2,$3,$4,$5,$6)',[p,c,session,numer,status,error]);
 }
 const legacy=(id:string)=>baza().query("UPDATE app_sessions SET auto_recovery=$2 WHERE id=$1",[id,LEGACY('x')]).then(()=>baza().query("UPDATE app_sessions SET auto_recovery=jsonb_set(auto_recovery,'{for}',to_jsonb(COALESCE(finished_at,updated_at)::text)) WHERE id=$1",[id]));

 it('„Własne” kraju: błędy kreacji ze środowiska wznawiają się same, mimo nowszej pracy kraju; po kolei, gdy kraj wolny',async()=>{
  const p=await product();
  const a=await own(p,{market:'cs-CZ',status:'partial',group:randomUUID(),minutesAgo:30,
   result:{incomplete:true,completed:1,missing_requirements:['Nie wszystkie zamówione obrazy powstały. Zapisano gotowe reklamy; sprawdź błędy przy pozostałych.']}});
  await creative(p,a,1,'done',null);await creative(p,a,2,'error',ENV);
  // Ocena sprzed poprawki (permanent bez powodu) i nowsza praca kraju (inna market_group), która dawniej odbierała ponowienie.
  await legacy(a);
  const b=await own(p,{market:'cs-CZ',status:'running',group:randomUUID()});
  await recoverStale();
  expect(await row(a)).toMatchObject({status:'partial',klasa:'transient',scheduled:true,auto_retries:0});
  // Kraj zajęty inną pracą „Własnych”: termin czeka bez liczenia próby.
  await due(a);await recoverStale();
  expect(await row(a)).toMatchObject({status:'partial',scheduled:true,auto_retries:0});
  await baza().query("UPDATE app_sessions SET status='completed',finished_at=now() WHERE id=$1",[b]);
  await recoverStale();
  expect(await row(a)).toMatchObject({status:'queued',auto_retries:1,message:'Ponawiam automatycznie (próba 1/3): usługa była chwilowo niedostępna.'});
  // Gotowa kreacja zostaje; wznowienie dotyczy tej samej sesji.
  expect((await baza().query("SELECT status FROM own_creatives WHERE session_id=$1 ORDER BY numer",[a])).rows.map(r=>r.status)).toEqual(['done','error']);
 });

 it('„Własne” bez odnawialnych błędów pozycji: decyzja człowieka z konkretnym powodem, bez ponawiania',async()=>{
  const p=await product();
  const a=await own(p,{market:'de-DE',status:'partial',minutesAgo:10,result:{incomplete:true,missing_requirements:['Nie wszystkie zamówione obrazy powstały. Zapisano gotowe reklamy; sprawdź błędy przy pozostałych.']}});
  await creative(p,a,1,'error','Obraz nie przeszedł kontroli po poprawce.');
  await recoverStale();
  expect(await row(a)).toMatchObject({status:'partial',klasa:'permanent',scheduled:false,komunikat:'Czeka na Twoją decyzję: Obraz nie przeszedł kontroli po poprawce.'});
 });

 it('tłumaczenia „Własnych” z ZodError starego poda ruszają same: ta sama sesja, kraj widzi pracę w toku',async()=>{
  const p=await product();const src=randomUUID();
  const error=JSON.stringify([{code:'invalid_union_discriminator',options:['concepts','film'],path:['job'],message:"Invalid discriminator value. Expected 'concepts' | 'film'"}],null,2);
  const t=await own(p,{market:'cs-CZ',status:'failed',error,minutesAgo:0,options:{own_translate_policy:'own-translate-v1',own:{job:'translate',source_ids:[src]}}});
  await baza().query("INSERT INTO product_market_fill(product_id,market_id,work_key,stage,request_id,state,session_id,attempts) VALUES($1,'cs-CZ',$2,'own',$3,'requested',$4,1)",[p,`translate:${src}`,randomUUID(),t]);
  await legacy(t);
  const state=async()=>(await translationItems(p,{main:'pl-PL',targets:['cs-CZ'],sources:[{id:src,numer:1,asset_id:randomUUID(),session_id:null,market_id:'pl-PL'}]})).items[0].state;
  expect(await state()).toBe('stopped');
  await recoverStale();
  expect(await row(t)).toMatchObject({status:'failed',klasa:'transient',scheduled:true});
  expect(await state()).toBe('working');
  await due(t);await recoverStale();
  expect(await row(t)).toMatchObject({status:'queued',auto_retries:1,message:'Ponawiam automatycznie (próba 1/3): zlecenie wziął starszy pod w trakcie wdrożenia.'});
  expect(await state()).toBe('working');
 });

 // Ocena transient bez terminu (termin skasował stary pod w trakcie rolling update) musi zostać podjęta przez nowy pod.
 const ORPHAN=(o:any={})=>({klasa:'transient',ocena:2,powod:'usługa była chwilowo niedostępna',szczegol:null,kategoria:'environment',komunikat:null,potwierdz:null,...o});
 const orphan=(id:string,o:any={})=>baza().query("UPDATE app_sessions SET next_auto_retry_at=NULL,auto_recovery=jsonb_set($2::jsonb,'{for}',to_jsonb(COALESCE(finished_at,updated_at)::text)) WHERE id=$1",[id,ORPHAN(o)]);
 const PARTIAL={incomplete:true,completed:1,missing_requirements:['Nie wszystkie zamówione obrazy powstały. Zapisano gotowe reklamy; sprawdź błędy przy pozostałych.']};

 it('ocena odnawialna bez terminu (skasowanego przez stary pod) dostaje termin, rusza po zwolnieniu etapu, z limitem 3 prób',async()=>{
  const p=await product();
  // Rynek główny: „Własne” z błędem środowiska i trwająca w tym czasie inna praca „Własnych” (etap zajęty).
  const a=await own(p,{market:'pl-PL',status:'partial',group:randomUUID(),minutesAgo:300,result:PARTIAL});
  await creative(p,a,1,'done',null);await creative(p,a,2,'error',ENV);
  const busy=await own(p,{market:'pl-PL',status:'running',group:randomUUID()});
  await orphan(a);
  await recoverStale();
  expect(await row(a)).toMatchObject({status:'partial',klasa:'transient',scheduled:true,auto_retries:0});
  // Stary pod znowu kasuje termin — kolejny przebieg nadaje go od nowa, nic nie stoi na zawsze.
  await baza().query('UPDATE app_sessions SET next_auto_retry_at=NULL WHERE id=$1',[a]);
  await recoverStale();
  expect(await row(a)).toMatchObject({status:'partial',scheduled:true,auto_retries:0});
  await recoverStale();expect(await row(a)).toMatchObject({status:'partial',auto_retries:0});
  await baza().query("UPDATE app_sessions SET status='completed',finished_at=now() WHERE id=$1",[busy]);
  await recoverStale();
  expect(await row(a)).toMatchObject({status:'queued',auto_retries:1,message:'Ponawiam automatycznie (próba 1/3): usługa była chwilowo niedostępna.'});
  // Proces padł między zajęciem terminu a wznowieniem przy trzeciej próbie: ocena bez terminu nie ponawia czwarty raz.
  const b=await own(p,{market:'pl-PL',status:'partial',group:randomUUID(),minutesAgo:60,result:PARTIAL});
  await creative(p,b,3,'error',ENV);
  await baza().query('UPDATE app_sessions SET auto_retries=3 WHERE id=$1',[b]);await orphan(b);
  await recoverStale();
  const last=await row(b);
  expect(last).toMatchObject({status:'partial',klasa:'exhausted',scheduled:false,auto_retries:3});
  expect(last.komunikat).toContain('3 automatyczne próby bez skutku');
 });

 it('„Własne” od zera kraju z uzupełnianiem: bez ponowień i bez decyzji człowieka; film, rynek główny i zlecenie tylko w kraju — jak dotąd',async()=>{
  const p=await product();
  await baza().query("INSERT INTO product_markets(product_id,market_id,auto_fill,added_at) VALUES($1,'pl-PL',false,now()-interval '20 days'),($1,'cs-CZ',true,now()-interval '1 day'),($1,'de-DE',true,now()-interval '1 day'),($1,'hu-HU',true,now()-interval '1 day')",[p]);
  const fill=(market:string,session:string)=>baza().query("INSERT INTO product_market_fill(product_id,market_id,work_key,stage,request_id,state,session_id,attempts) VALUES($1,$2,$3,'own',$4,'requested',$5,1)",[p,market,randomUUID(),randomUUID(),session]);
  // cs-CZ: kopia pracy rynku głównego z uzupełniania (wpis product_market_fill), w kraju trwa tłumaczenie ulubionych.
  const cs=await own(p,{market:'cs-CZ',status:'partial',group:randomUUID(),minutesAgo:360,result:PARTIAL});
  await creative(p,cs,1,'done',null);await creative(p,cs,2,'error',ENV);await fill('cs-CZ',cs);await orphan(cs);
  const tr=await own(p,{market:'cs-CZ',status:'running',options:{own_translate_policy:'own-translate-v1',own:{job:'translate',source_ids:[randomUUID()]}}});
  // hu-HU: rozdział sprzed tłumaczeń (ta sama market_group co praca rynku głównego), timeout autora.
  const group=randomUUID();
  await own(p,{market:'pl-PL',status:'completed',group,minutesAgo:400});
  const hu=await own(p,{market:'hu-HU',status:'failed',group,minutesAgo:380,error:'Autor: sytuacje → zamknięte słowa: Autor nie odpowiedział w limicie 290 s. Nie ponowiono tego zapytania w tym przebiegu.'});
  // Kontrola: film kraju z uzupełniania i zlecenie operatorki tylko w de-DE (bez kopii w rynku głównym).
  const film=await own(p,{market:'cs-CZ',status:'partial',group:randomUUID(),minutesAgo:350,result:{incomplete:true,missing_requirements:['Nie wszystkie zamówione filmy powstały.']},options:{own:{job:'film',count:1}}});
  await creative(p,film,4,'error',ENV);await fill('cs-CZ',film);
  const de=await own(p,{market:'de-DE',status:'partial',group:randomUUID(),minutesAgo:30,result:PARTIAL});
  await creative(p,de,5,'error',ENV);
  await recoverStale();
  for(const id of [cs,hu])expect(await row(id)).toMatchObject({klasa:'superseded',komunikat:null,scheduled:false,auto_retries:0});
  expect(await row(cs)).toMatchObject({status:'partial'});expect(await row(hu)).toMatchObject({status:'failed'});
  expect(await row(film)).toMatchObject({klasa:'transient',scheduled:true});
  expect((await row(de)).status).toBe('queued');
  // Kraj wolny — zastąpiona praca dalej nie rusza; gotowa kreacja zostaje.
  await baza().query("UPDATE app_sessions SET status='completed',finished_at=now() WHERE id=$1",[tr]);
  for(let i=0;i<3;i++)await recoverStale();
  expect(await row(cs)).toMatchObject({status:'partial',klasa:'superseded',scheduled:false,auto_retries:0});
  expect((await baza().query('SELECT status FROM own_creatives WHERE session_id=$1 ORDER BY numer',[cs])).rows.map(r=>r.status)).toEqual(['done','error']);
  // Lista produktów: kraj z samą zastąpioną pracą nie świeci błędem.
  expect((await productMarkets([p])).get(p)!.find(m=>m.id==='hu-HU')!.state).not.toBe('error');
  // Ten sam kraj bez uzupełniania (wyłączone): praca od zera wraca do zwykłych ponowień.
  await baza().query("UPDATE product_markets SET auto_fill=false WHERE product_id=$1 AND market_id='cs-CZ'",[p]);
  await orphan(cs);await recoverStale();
  expect(await row(cs)).toMatchObject({klasa:'transient'});
 });
 // Kraj dostaje tylko kopie reklam gotowych i polubionych w rynku głównym: kopie krajów powielone z Polski dawnym uzupełnianiem i rozdziałem dostają superseded — bez ponowień, bez
 // komunikatu — a jednorazowe ponowienie z galerią rusza tylko polską kopię.
 it('dawne kopie krajów: superseded bez ponowień i komunikatu; ponowienie z galerią tylko kopii rynku głównego',async()=>{
  const p=await product(),key=randomUUID(),SKU='Blokada zgodności SKU: wybrane zdjęcie żółtego SKU nie pokazuje złącza ani sterownika; poproszono operatora o potwierdzenie.';
  const recovery={klasa:'permanent',ocena:2,komunikat:'Zdjęcia wybranego wariantu nie pokazują elementów, które demonstruje reklama źródłowa — dodaj ich zdjęcie albo opis albo zgódź się na zmianę tych scen, potem „Wznów”.'};
  for(const [m,fill] of [['pl-PL',false],['de-DE',true],['cs-CZ',true],['sk-SK',true]] as const)await baza().query('INSERT INTO product_markets(product_id,market_id,auto_fill) VALUES($1,$2,$3)',[p,m,fill]);
  const copySession=async(market:string,options:any,request_id=randomUUID())=>{
   const id=(await baza().query(`INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,message,result,step,max_steps,budget_usd,reserved_usd,deadline_at,finished_at,market_id,auto_recovery)
    VALUES($1,$2,'creatives','t','t',$3,'partial','Zapisano wynik częściowy.',$4,0,500,40,0,now()-interval '3 days',now()-interval '3 days',$5,$6) RETURNING id`,
    [request_id,p,{options:{creative_flow:'copy_v1',agent_flow:'session_v1',...options}},{creatives:[],missing_requirements:[`Reklama internet-1: ${SKU}`]},market,recovery])).rows[0].id as string;
   await baza().query("UPDATE app_sessions SET auto_recovery=auto_recovery||jsonb_build_object('for',COALESCE(finished_at,updated_at)::text) WHERE id=$1",[id]);
   const asset=(await baza().query("INSERT INTO app_assets(product_id,session_id,kind,name,mime_type,size_bytes,sha256,storage_key) VALUES($1,$2,'source','z.mp4','video/mp4',1,$3,'k') RETURNING id",[p,id,randomUUID()])).rows[0].id;
   const job=(await baza().query(`INSERT INTO ad_copy_jobs(session_id,source_ad_id,source_asset_id,source_probe,context,status,blocker) VALUES($1,'internet-1',$2,'{"duration_s":12}',$3,'blocked',$4) RETURNING id`,
    [id,asset,{production_policy:REFERENCE_FIRST_POLICY,photo_ids:[randomUUID(),randomUUID(),randomUUID()],format:'9:16'},SKU])).rows[0].id as string;
   return {id,job};
  };
  const pl=await copySession('pl-PL',{},key);
  // DE z dawnego uzupełniania (wpis product_market_fill), CZ z rozdziału (ta sama market_group co Polska), SK — zlecenie tylko w kraju.
  const de=await copySession('de-DE',{market_group:key,copy_ad_ids:['internet-1']});
  await baza().query("INSERT INTO product_market_fill(product_id,market_id,work_key,stage,source_session_id,request_id,state,session_id,attempts) VALUES($1,'de-DE',$2,'creatives',$3,$4,'requested',$5,0)",[p,key,pl.id,randomUUID(),de.id]);
  await baza().query("UPDATE app_sessions SET input=jsonb_set(input,'{options,market_group}',to_jsonb($2::text)) WHERE id=$1",[pl.id,key]);
  const cs=await copySession('cs-CZ',{market_group:key});
  const sk=await copySession('sk-SK',{});
  const jobOf=async(id:string)=>(await baza().query('SELECT context FROM ad_copy_jobs WHERE id=$1',[id])).rows[0].context;
  await recoverStale();
  expect(await row(pl.id)).toMatchObject({status:'queued',auto_retries:1,message:'Ponawiam automatycznie (próba 1/3): agent uzupełnia braki wyniku.'});
  expect((await jobOf(pl.job)).gallery_retry).toBe(SKU_GALLERY_POLICY);
  for(const c of [de,cs]){
   expect(await row(c.id)).toMatchObject({status:'partial',klasa:'superseded',komunikat:null,scheduled:false,auto_retries:0});
   expect((await jobOf(c.job)).gallery_retry).toBeUndefined();
  }
  // Kraje bez prac do decyzji człowieka: bez ulubionych polskich kopii nie mają odpowiedników do zrobienia.
  const view=await productMarketView(p);
  for(const m of ['de-DE','cs-CZ'])expect(view.markets.find(x=>x.id===m)).toMatchObject({ads:{total:0},todo:[]});
  // Zlecenie operatorki tylko w tym kraju (bez kopii w rynku głównym) — jak dotąd: jednorazowe ponowienie z galerią.
  expect(await row(sk.id)).toMatchObject({status:'queued'});
  // Kolejne przebiegi nic nie zmieniają; praca odpowiedników (znacznik) nie jest zastąpiona.
  await recoverStale();
  for(const c of [de,cs])expect(await row(c.id)).toMatchObject({status:'partial',klasa:'superseded'});
  const counterpart=await copySession('de-DE',{market_group:key,copy_ad_ids:['internet-1'],copy_counterparts:COPY_COUNTERPARTS});
  await baza().query("UPDATE app_sessions SET finished_at=now()-interval '10 minutes',updated_at=now()-interval '10 minutes',auto_recovery=NULL,result=jsonb_build_object('creatives','[]'::jsonb,'missing_requirements',jsonb_build_array('Reklama internet-1: Produkcja zakończyła się bez gotowego filmu.')) WHERE id=$1",[counterpart.id]);
  await baza().query("UPDATE ad_copy_jobs SET context=context||jsonb_build_object('evidence_policy',$2::text) WHERE id=$1",[counterpart.job,SKU_GALLERY_POLICY]);
  await recoverStale();
  expect(await row(counterpart.id)).toMatchObject({status:'queued',message:'Ponawiam automatycznie (próba 1/3): produkcja filmu nie dobiegła końca.'});
 });
});
