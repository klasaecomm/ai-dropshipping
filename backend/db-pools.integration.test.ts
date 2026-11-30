// Osobna pula sklepów na prawdziwym PostgreSQL: zaplecze (panel, workery, agenci) z całą swoją pulą zajętą nie zatrzymuje
// sklepów, a kolejka do żadnej puli nie wisi bez końca.
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {baza,biezacaPula,closeDb,initDb,pula,rozgrzejSklepy,sklepy} from './db';
import {storefront} from './store-runtime';
import {commercePublic} from './commerce-routes';

const SHOP_HOST='shops.localhost:8080';
const shopRequest=(path:string)=>new Request(`https://${SHOP_HOST}${path}`,{headers:{host:SHOP_HOST}});
const timed=async<T>(work:()=>Promise<T>)=>{const t=Date.now();const value=await work();return {value,ms:Date.now()-t};};

describe.skipIf(!process.env.TEST_DATABASE_URL)('osobne pule połączeń: sklepy i zaplecze',()=>{
 const held:PoolClient[]=[];
 const batch='pule-'+randomUUID().slice(0,8),draft=randomUUID(),build=randomUUID();
 beforeAll(async()=>{
  process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await closeDb();
  // Mała pula zaplecza i krótkie limity, żeby test trwał chwilę; mechanizm ten sam co przy 11/5 na produkcji.
  vi.stubEnv('DB_POOL_MAX','3');vi.stubEnv('DB_POOL_WAIT_MS','400');
  vi.stubEnv('DB_STORE_POOL_MAX','2');vi.stubEnv('DB_STORE_POOL_WAIT_MS','400');vi.stubEnv('DB_STORE_STATEMENT_TIMEOUT_MS','500');
  await initDb();
  await baza().query("INSERT INTO store_build_drafts(id,source,product_id,request_id,request_hash,template_id,template_version,spec,status,market_id) VALUES($1,'ai',$2,$3,'h','more-nutrition','2026-10-05.2',$4::jsonb,'awaiting_instruction','pl-PL')",
   [draft,randomUUID(),randomUUID(),JSON.stringify({template:{name:'Wzorzec'},product_snapshot:{product:{name:'Produkt'}}})]);
  await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,build_mode,status,sale_stage,market_id,trial_batch,offer) VALUES($1,$2,$3,'v','visual_preview','ready','sale','pl-PL',$4,'{}'::jsonb)",[build,draft,randomUUID(),batch]);
 });
 afterAll(async()=>{
  for(const c of held.splice(0))c.release();
  await baza().query('DELETE FROM store_build_runs WHERE id=$1',[build]).catch(()=>{});
  await baza().query('DELETE FROM store_build_drafts WHERE id=$1',[draft]).catch(()=>{});
  await closeDb();vi.unstubAllEnvs();
 });

 it('kontekst sklepów obejmuje całe żądanie, także pracę asynchroniczną; poza nim — zaplecze',async()=>{
  expect(biezacaPula()).toBe('zaplecze');
  const inShop=await sklepy(async()=>{
   await new Promise(r=>setTimeout(r,5));
   const later=await new Promise<string>(r=>setImmediate(()=>r(biezacaPula())));
   return {pool:baza(),later,name:(await baza().query('SELECT current_setting(\'application_name\') AS n')).rows[0].n};
  });
  expect(inShop.pool).toBe(pula('sklepy'));expect(inShop.later).toBe('sklepy');expect(inShop.name).toBe('dropshipping-ai-sklepy');
  expect(baza()).toBe(pula('zaplecze'));
  expect((await baza().query('SELECT current_setting(\'application_name\') AS n')).rows[0].n).toBe('dropshipping-ai-zaplecze');
  // Sklepy z limitem zapytania, zaplecze bez (długie raporty, start schematu).
  expect((await sklepy(()=>baza().query('SHOW statement_timeout'))).rows[0].statement_timeout).toBe('500ms');
  expect((await baza().query('SHOW statement_timeout')).rows[0].statement_timeout).toBe('0');
 });

 it('stałe połączenia sklepów: otwarte przy starcie i trzymane mimo bezczynności',async()=>{
  await rozgrzejSklepy();
  // Komplet (min = max) i trzymany mimo bezczynności dłuższej niż czas zamykania bezczynnych zaplecza.
  expect(pula('sklepy').totalCount).toBe(2);
  await new Promise(r=>setTimeout(r,1200));
  expect(pula('sklepy').totalCount).toBe(2);
  const open=await baza().query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name='dropshipping-ai-sklepy' AND datname=current_database()");
  expect(open.rows[0].n).toBeGreaterThanOrEqual(2);
 });

 it('zaplecze zajmuje całą swoją pulę — sklep dalej odpowiada, a zaplecze dostaje błąd po limicie zamiast czekać bez końca',async()=>{
  // Trzy „zatkane” połączenia zaplecza: transakcja z blokadą wiersza budowy, która czeka na coś poza bazą (jak transakcje z siecią w środku).
  for(let i=0;i<3;i++){const c=await pula('zaplecze').connect();held.push(c);await c.query('BEGIN');}
  await held[0].query('SELECT id FROM store_build_runs WHERE id=$1 FOR UPDATE',[build]);
  expect(pula('zaplecze').idleCount).toBe(0);
  // Kontrola: kolejne zapytanie zaplecza czeka na połączenie najwyżej DB_POOL_WAIT_MS (wcześniej — bez limitu).
  const blocked=await timed(()=>baza().query('SELECT 1').then(()=>'ok',e=>(e as Error).message));
  expect(blocked.value).toBe('timeout exceeded when trying to connect');expect(blocked.ms).toBeLessThan(2000);
  // Sklep: lista testów sklepów (dwa odczyty) i nieznana domena — od razu, z puli sklepów.
  const page=await timed(()=>sklepy(()=>storefront(shopRequest(`/trials/${batch}/?json=1`))));
  expect(page.value!.status).toBe(200);expect(page.ms).toBeLessThan(1500);
  expect((await page.value!.json()).builds.map((b:any)=>b.id)).toEqual([build]);
  const unknown=await sklepy(()=>storefront(shopRequest('/d/nieznany-sklep.example/')));
  expect(unknown!.status).toBe(404);
  // Ten sam odczyt sklepu bez kontekstu sklepów stanąłby w kolejce zaplecza — to był stan sprzed zmiany.
  await expect(storefront(shopRequest(`/trials/${batch}/?json=1`))).rejects.toThrow('timeout exceeded when trying to connect');
  for(const c of held.splice(0)){await c.query('ROLLBACK');c.release();}
 });

 it('sklep nie czeka bez końca na blokadę zaplecza: zapytanie sklepu kończy się po statement_timeout, a połączenie wraca do puli',async()=>{
  const lock=await pula('zaplecze').connect();held.push(lock);
  await lock.query('BEGIN');await lock.query('SELECT id FROM store_build_runs WHERE id=$1 FOR UPDATE',[build]);
  const waited=await timed(()=>sklepy(()=>baza().query("UPDATE store_build_runs SET updated_at=now() WHERE id=$1",[build])).then(()=>'ok',e=>(e as {code?:string}).code));
  expect(waited.value).toBe('57014');expect(waited.ms).toBeLessThan(3000);
  await lock.query('ROLLBACK');lock.release();held.splice(0);
  // Pula sklepów po błędzie działa dalej.
  expect((await sklepy(()=>baza().query('SELECT 1 AS ok'))).rows[0].ok).toBe(1);
 });

 // Klient sklepu nie może dostać wewnętrznej treści błędu (np. „timeout exceeded when trying to connect”, adres usługi).
 it('klient sklepu dostaje ogólny tekst zamiast treści błędu: oferta przy pełnej puli, kasa sklepu PL przy awarii i złe dane zamówienia',async()=>{
  vi.stubEnv('COMMERCE_PUBLIC','on');
  const shop=[await pula('sklepy').connect(),await pula('sklepy').connect()];held.push(...shop);
  const offer=await sklepy(()=>commercePublic(new Request(`https://tupikwash.example/functions/v1/store-offer?store_id=${randomUUID()}`)));
  expect(offer!.status).toBe(500);
  const body=await offer!.text();expect(JSON.parse(body)).toEqual({error:'Oferta chwilowo niedostępna',code:'OFFER_UNAVAILABLE'});expect(body).not.toContain('timeout');
  for(const c of held.splice(0))c.release();
  // Sklep PL (bez rynku) w sprzedaży: awaria backendu sprzedaży z adresem w treści błędu.
  const sale=randomUUID();
  await baza().query("INSERT INTO store_build_runs(id,draft_id,request_id,instruction_version,build_mode,status,sale_stage,market_id,offer,candidate_hash) VALUES($1,$2,$3,'v','full','ready','sale','pl-PL','{}'::jsonb,$4)",[sale,draft,randomUUID(),'a'.repeat(64)]);
  try{
   vi.stubGlobal('fetch',vi.fn(async()=>{throw Object.assign(new Error('connect ECONNREFUSED 203.0.113.2:3000'),{code:'ECONNREFUSED'});}));
   const checkout=(body:string)=>sklepy(()=>storefront(new Request(`https://${SHOP_HOST}/s/${sale}/live/checkout`,{method:'POST',headers:{host:SHOP_HOST,'content-type':'application/json','idempotency-key':randomUUID()},body})));
   const failed=await checkout(JSON.stringify({quantity:1}));
   expect(failed!.status).toBe(422);
   const text=await failed!.text();expect(JSON.parse(text)).toEqual({error:'Nie udało się rozpocząć płatności. Spróbuj ponownie',code:'CHECKOUT_FAILED'});
   expect(text).not.toMatch(/ECONNREFUSED|10\.43/);
   const bad=await checkout('{nie json');
   expect(await bad!.json()).toEqual({error:'Nieprawidłowe dane zamówienia',code:'INVALID_REQUEST'});
  }finally{vi.unstubAllGlobals();await baza().query('DELETE FROM store_build_runs WHERE id=$1',[sale]);}
 });

 it('pełna pula sklepów: kolejne żądanie dostaje błąd po limicie czekania, nie wisi',async()=>{
  const shop=[await pula('sklepy').connect(),await pula('sklepy').connect()];held.push(...shop);
  const r=await timed(()=>sklepy(()=>baza().query('SELECT 1')).then(()=>'ok',e=>(e as Error).message));
  expect(r.value).toBe('timeout exceeded when trying to connect');expect(r.ms).toBeLessThan(2000);
  for(const c of held.splice(0))c.release();
  expect((await sklepy(()=>baza().query('SELECT 1 AS ok'))).rows[0].ok).toBe(1);
 });
});
