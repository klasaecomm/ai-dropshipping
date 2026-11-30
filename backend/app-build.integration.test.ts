// Sesje a wersje aplikacji przy rolling update (app-build.ts) na prawdziwym PostgreSQL: sesja zapisana przez nowszy, działający build
// (tłumaczenia „Własnych” z own.job='translate') zostaje w kolejce dla niego — starszy pod jej nie bierze i nie kończy failed.
import {afterAll,beforeAll,beforeEach,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {APP_BUILD,baza,closeDb,initDb} from './db';
import {NEWER_BUILD_SQL,reportBuild} from './app-build';
import {resumeSession,workerTick} from './workflow';

const enabled=!!process.env.TEST_DATABASE_URL;
const searchId='00000000-0000-4000-8000-0000000000b7';
const productId='00000000-0000-4000-8000-0000000000b8';
const settle=()=>new Promise(r=>setTimeout(r,400));

describe.skipIf(!enabled)('sesje a wersje aplikacji przy wdrożeniu',()=>{
 beforeAll(async()=>{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await initDb();});
 beforeEach(async()=>{
  await baza().query('TRUNCATE app_builds,app_calls,app_assets,app_sessions,ai_product_search_results,ai_product_search_sessions CASCADE');
  await baza().query("INSERT INTO ai_product_search_sessions(id,request_id,status,target,prompt,settings) VALUES($1,$2,'complete',8,'p','{}')",[searchId,randomUUID()]);
  await baza().query("INSERT INTO ai_product_search_results(id,session_id,ad_id,name,family,family_key,canonical_url,landing_page,share_url,days_active,brand_name,evidence,problem,reason,risks,next_check) VALUES($1,$2,1,'Szlafrok','s','s','example.com/b','https://example.com/b','',30,'Src','{}','P','R','R','N')",[productId,searchId]);
  // Ten proces to starszy build (zgłoszony godzinę temu), „nowy” — build wdrażany teraz.
  await reportBuild(true);
  await baza().query("UPDATE app_builds SET first_seen_at=now()-interval '1 hour' WHERE sha=$1",[APP_BUILD]);
  await baza().query("INSERT INTO app_builds(sha,first_seen_at,last_seen_at) VALUES('nowy',now(),now())");
 });
 afterAll(async()=>{await baza().query('TRUNCATE app_builds,app_sessions,ai_product_search_results,ai_product_search_sessions CASCADE');await closeDb();});
 const translation=(build:string|null,status='queued')=>baza().query(`INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input,status,error,market_id,deadline_at,finished_at,app_build)
  VALUES($1,$2,'own','t','t',$3,$4,$5,'cs-CZ',now()+interval '2 hours',CASE WHEN $4='failed' THEN now() END,$6) RETURNING id`,
  [randomUUID(),productId,{options:{own_translate_policy:'own-translate-v1',own:{job:'translate',source_ids:[randomUUID()]}}},status,status==='failed'?'x':null,build]).then(r=>r.rows[0].id as string);
 const state=async(id:string)=>(await baza().query('SELECT status,worker_id,app_build FROM app_sessions WHERE id=$1',[id])).rows[0];

 it('połączenie niesie build procesu, a nowa sesja dostaje go domyślnie',async()=>{
  expect((await baza().query("SELECT current_setting('app.build',true) AS b")).rows[0].b).toBe(APP_BUILD);
  const id=(await baza().query("INSERT INTO app_sessions(request_id,product_id,stage,prompt,prompt_version,input) VALUES($1,$2,'own','t','t','{}') RETURNING id",[randomUUID(),productId])).rows[0].id;
  expect((await state(id)).app_build).toBe(APP_BUILD);
 });

 it('starszy pod nie bierze sesji nowszego, działającego buildu — zostaje w kolejce zamiast failed; po wycofaniu nowszego bierze',async()=>{
  const id=await translation('nowy');
  await workerTick();await settle();
  expect(await state(id)).toMatchObject({status:'queued',worker_id:null,app_build:'nowy'});
  const newer=async()=>(await baza().query(`SELECT ${NEWER_BUILD_SQL('s.app_build')} AS newer FROM app_sessions s WHERE s.id=$1`,[id])).rows[0].newer;
  expect(await newer()).toBe(true);
  // Nowszy build przestał się zgłaszać (wycofane wdrożenie): sesja znów jest wspólna.
  await baza().query("UPDATE app_builds SET last_seen_at=now()-interval '10 minutes' WHERE sha='nowy'");
  expect(await newer()).toBe(false);
  // Sesja starszego buildu albo sprzed zmiany (bez app_build) — jak dotąd, dla każdego poda.
  const old=await translation(null,'failed');
  expect((await baza().query(`SELECT ${NEWER_BUILD_SQL('s.app_build')} AS newer FROM app_sessions s WHERE s.id=$1`,[old])).rows[0].newer).toBe(false);
 });

 it('wznowienie zapisuje build wznawiającego, bez obniżania wersji sesji nowszego buildu',async()=>{
  const legacy=await translation(null,'failed');
  expect((await resumeSession(legacy)).status).toBe('queued');
  expect(await state(legacy)).toMatchObject({status:'queued',app_build:APP_BUILD});
  await baza().query("UPDATE app_sessions SET status='completed' WHERE id=$1",[legacy]);
  const newer=await translation('nowy','failed');
  expect((await resumeSession(newer)).status).toBe('queued');
  expect(await state(newer)).toMatchObject({status:'queued',app_build:'nowy'});
 });
});
