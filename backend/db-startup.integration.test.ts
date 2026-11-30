// Start schematu przy wdrożeniu nie zatrzymuje sklepów (inaczej 503 przez kilka minut) — na prawdziwym PostgreSQL.
// Odtworzenie: stary pod trzyma BEGIN + SELECT … FOR UPDATE OF r na store_build_runs (versionPriceTick) i w tej transakcji czeka na
// odczyt store_build_runs innym połączeniem (mainStorePrice); nowy pod uruchamia schemat (ALTER TABLE store_build_runs → ACCESS
// EXCLUSIVE). Bez limitu migracja stoi w kolejce za transakcją, a odczyt za migracją — cykl, którego PostgreSQL nie widzi.
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {baza,closeDb,initDb,IDLE_IN_TRANSACTION_MS,LimitStartuSchematu} from './db';

describe.skipIf(!process.env.TEST_DATABASE_URL)('start schematu bez zatrzymywania ruchu',()=>{
 const url=process.env.TEST_DATABASE_URL!;
 const draft=randomUUID(),build=randomUUID(),product=randomUUID();
 const opened:pg.Client[]=[];
 const client=async()=>{const c=new pg.Client({connectionString:url});c.on('error',()=>{});await c.connect();opened.push(c);return c;};
 // Transakcja starego poda: blokada wiersza budowy, jak versionPriceTick.
 const holdRow=async()=>{const c=await client();await c.query('BEGIN');await c.query('SELECT r.id FROM store_build_runs r JOIN store_build_drafts d ON d.id=r.draft_id WHERE r.id=$1 FOR UPDATE OF r',[build]);return c;};
 // Odczyt sklepu / mainStorePrice: zwykły SELECT z puli aplikacji.
 const readRun=async()=>{const t=Date.now();await baza().query('SELECT id,offer FROM store_build_runs WHERE id=$1 AND deleted_at IS NULL',[build]);return Date.now()-t;};
 // Żądanie blokady migracji w kolejce do tabel, których dotyka transakcja starego poda.
 const waiting=async()=>Number((await baza().query("SELECT count(*) AS n FROM pg_locks WHERE NOT granted AND locktype='relation' AND relation IN ('store_build_runs'::regclass,'store_build_drafts'::regclass)")).rows[0].n);
 const until=async(check:()=>Promise<boolean>,ms=5000)=>{const end=Date.now()+ms;while(Date.now()<end){if(await check())return true;await new Promise(r=>setTimeout(r,10));}return false;};
 const forget=()=>baza().query("DELETE FROM app_schema_state WHERE name='schema.sql'");

 beforeAll(async()=>{
  process.env.DATABASE_URL=url;await initDb();
  await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status,market_id) VALUES($1,'ai',$2,$3,'h','more-nutrition','2026-10-05.2','{}'::jsonb,'awaiting_instruction','pl-PL')",[draft,product,randomUUID()]);
  await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,build_mode,status,sale_stage,market_id,offer) VALUES($1,$2,$3,'v','full','ready','sale','pl-PL','{}'::jsonb)",[build,draft,randomUUID()]);
 });
 afterAll(async()=>{
  for(const c of opened)await c.end().catch(()=>{});
  await initDb();
  await baza().query('DELETE FROM store_build_runs WHERE id=$1',[build]);await baza().query('DELETE FROM store_build_drafts WHERE id=$1',[draft]);
  await closeDb();
 });

 it('kontrola: ALTER TABLE bez lock_timeout za transakcją z blokadą wiersza zatrzymuje każdy kolejny odczyt tabeli',async()=>{
  const old=await holdRow(),migration=await client(),reader=await client();
  await migration.query('BEGIN');
  const alter=migration.query('ALTER TABLE store_build_runs ADD COLUMN IF NOT EXISTS wait_key text');
  expect(await until(async()=>(await waiting())>0)).toBe(true);
  await reader.query("SET statement_timeout='700ms'");
  await expect(reader.query('SELECT id FROM store_build_runs WHERE id=$1',[build])).rejects.toMatchObject({code:'57014'});
  await old.query('COMMIT');await alter;await migration.query('ROLLBACK');
 });

 it('9.11: migracja po lock_timeout ustępuje — odczyt z wnętrza transakcji przechodzi, transakcja kończy się, schemat w kolejnej próbie',async()=>{
  await forget();
  const old=await holdRow(),logs:string[]=[];
  const schema=initDb({lockTimeout:'300ms',delays:[200],deadlineMs:30000,log:l=>logs.push(l)});
  // Migracja jest w kolejce przed odczytem.
  expect(await until(async()=>(await waiting())>0)).toBe(true);
  // mainStorePrice z wnętrza transakcji starego poda: czeka najwyżej do lock_timeout migracji (wcześniej — bez końca).
  expect(await readRun()).toBeLessThan(2000);
  await old.query('COMMIT');
  const result=await schema;
  expect(result.applied).toBe(true);
  expect(result.attempts).toBeGreaterThan(1);
  expect(logs.some(l=>l.includes('55P03'))).toBe(true);
  expect((await baza().query("SELECT checksum FROM app_schema_state WHERE name='schema.sql'")).rows[0].checksum).toMatch(/^[a-f0-9]{64}$/);
 });

 it('schemat bez zmian: start nie bierze blokad tabel — kończy się od razu mimo trwającej transakcji z blokadą wiersza',async()=>{
  await initDb();
  const old=await holdRow();
  const t=Date.now(),result=await initDb({lockTimeout:'300ms',delays:[200],deadlineMs:1000});
  expect(result).toEqual({applied:false,attempts:1});
  expect(Date.now()-t).toBeLessThan(1000);
  expect(await readRun()).toBeLessThan(500);
  await old.query('COMMIT');
 });

 it('blokada nie puszcza do końca limitu: start kończy się błędem lock_timeout (restart kontenera), a ruch przez cały czas idzie',async()=>{
  await forget();
  const old=await holdRow(),reads:number[]=[];
  let done=false;
  const schema=initDb({lockTimeout:'200ms',delays:[150],deadlineMs:1200,log:()=>{}}).finally(()=>{done=true;});
  const traffic=(async()=>{while(!done){reads.push(await readRun());await new Promise(r=>setTimeout(r,25));}})();
  // Koniec limitu startu (druga runda: limit obejmuje też ostatnią próbę — lock_timeout albo statement_timeout schematu).
  const error=await schema.then(()=>null,e=>e);
  await traffic;await old.query('COMMIT');
  expect(error).toBeInstanceOf(LimitStartuSchematu);expect(['55P03','57014']).toContain(error.code);
  expect(reads.length).toBeGreaterThan(2);
  // Pojedynczy odczyt czeka najwyżej na lock_timeout jednej próby (+ zapas na wolną maszynę testową).
  expect(Math.max(...reads)).toBeLessThan(1000);
  expect((await initDb()).applied).toBe(true);
 });

 it('siatka bezpieczeństwa: połączenia puli mają idle_in_transaction_session_timeout, a zamknięta przez serwer sesja nie kończy procesu',async()=>{
  expect(IDLE_IN_TRANSACTION_MS).toBe(300_000);
  expect((await baza().query('SHOW idle_in_transaction_session_timeout')).rows[0].idle_in_transaction_session_timeout).toBe('5min');
  const c=await baza().connect();
  await c.query('BEGIN');await c.query("SET LOCAL idle_in_transaction_session_timeout='200ms'");
  await c.query('SELECT id FROM store_build_runs WHERE id=$1 FOR UPDATE',[build]);
  await new Promise(r=>setTimeout(r,800));
  // Serwer zamknął sesję i zwolnił blokadę wiersza; to połączenie jest martwe, pula je odrzuca, a kolejne działają.
  await expect(c.query('SELECT 1')).rejects.toThrow();
  c.release();
  const other=await client();
  await other.query('BEGIN');
  expect((await other.query('SELECT id FROM store_build_runs WHERE id=$1 FOR UPDATE NOWAIT',[build])).rowCount).toBe(1);
  await other.query('ROLLBACK');
  expect((await baza().query('SELECT 1 AS ok')).rows[0].ok).toBe(1);
 });
});
