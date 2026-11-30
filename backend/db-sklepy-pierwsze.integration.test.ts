// Sklepy pierwsze na prawdziwym PostgreSQL z max_connections=40: brak miejsca w bazie
// przy wdrożeniach pod rząd trafia wyłącznie w zaplecze. Pod w pracy, kopia, kończące się pody i nowy pod: sklepy nowego poda nie dostają
// błędu, a pod bez kompletu połączeń sklepów nie jest gotowy (stary dalej obsługuje ruch). Do tego: gotowość bez czekania w kolejce puli
// i limit startu schematu także na blokadę doradczą (982771,1) i pełną bazę.
// Test zapełnia bazę połączeniami „innych podów”, więc biegnie tylko na małej bazie testowej (max_connections ≤ 60).
import {afterAll,afterEach,beforeAll,describe,expect,it,vi} from 'vitest';
import pg from 'pg';
import {baza,budzet,closeDb,initDb,jednaKopia,LimitStartuSchematu,otwartePolaczenia,poolConfig,sklepy,stanSklepow,utrzymujSklepy,WOLNE_W_BAZIE} from './db';

const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
const url=()=>process.env.TEST_DATABASE_URL!;

describe.skipIf(!process.env.TEST_DATABASE_URL)('sklepy pierwsze: pełna baza przy wdrożeniu',()=>{
 let admin:pg.Client,maxConnections=0;
 const inni:pg.Client[]=[];
 /** „Inny pod”: połączenia z tą samą rolą co aplikacja (bez rezerwy superużytkownika). */
 const polacz=async(name:string)=>{const c=new pg.Client({connectionString:url(),application_name:name});c.on('error',()=>{});await c.connect();inni.push(c);return c;};
 const zamknij=async(n:number)=>{for(const c of inni.splice(Math.max(0,inni.length-n)))await c.end().catch(()=>{});};
 /** Zapełnia bazę połączeniami innych podów, aż baza odmówi (53300), potem zwalnia `zostaw` miejsc. */
 const zapelnij=async(zostaw:number)=>{
  // Połączenia zamknięte chwilę wcześniej (poprzedni test) mogą jeszcze wychodzić z bazy: odmowa dwa razy z rzędu, w odstępie 200 ms.
  for(let odmowy=0;odmowy<2;){try{await polacz('inny-pod-zapas');odmowy=0;}catch(e){expect((e as {code?:string}).code).toBe('53300');odmowy++;await sleep(200);}}
  await zamknij(zostaw);
 };
 const wBazie=async()=>{
  const rows=(await admin.query(`SELECT application_name AS name,count(*)::int AS n FROM pg_stat_activity WHERE datname=current_database() AND backend_type='client backend' GROUP BY 1`)).rows;
  const n=(p:string)=>rows.filter(r=>String(r.name).startsWith(p)).reduce((a,r)=>a+r.n,0);
  return {sklepy:n('dropshipping-ai-sklepy'),zaplecze:n('dropshipping-ai-zaplecze'),blokady:n('dropshipping-ai-blokady'),razem:rows.reduce((a,r)=>a+r.n,0)};
 };
 /** Ruch sklepów: `lanes` równoległych żądań, każde po kilka zapytań, przez `ms`; błędy zbierane. */
 const ruchSklepow=async(ms:number,lanes=20)=>{
  const errors:string[]=[];let done=0;const until=Date.now()+ms;
  await Promise.all(Array.from({length:lanes},async()=>{while(Date.now()<until){
   await sklepy(async()=>{await baza().query('SELECT 1');await baza().query('SELECT pg_sleep(0.005)');}).then(()=>{done++;},e=>{errors.push(`${(e as {code?:string}).code??''} ${(e as Error).message}`);});
  }}));
  return {errors,done};
 };
 beforeAll(async()=>{
  process.env.DATABASE_URL=url();await closeDb();
  admin=new pg.Client({connectionString:url(),application_name:'test-admin'});await admin.connect();
  maxConnections=Number((await admin.query('SHOW max_connections')).rows[0].max_connections);
  if(maxConnections<=60)await initDb();
 });
 // Po teście baza wraca do samego połączenia testu (zamknięte połączenia wychodzą z bazy z opóźnieniem).
 afterEach(async()=>{
  await zamknij(inni.length);await closeDb();vi.unstubAllEnvs();
  for(let i=0;i<100&&(await wBazie()).razem>1;i++)await sleep(20);
 });
 afterAll(async()=>{await admin?.end();});

 it('budżet połączeń przy wdrożeniu: pod w pracy + kopia + 2 kończące się pody + nowy pod mieszczą się w 37; nowy pod ma komplet sklepów bez żadnej odmowy bazy',async ctx=>{
  if(maxConnections>60)ctx.skip();
  const b=budzet();
  // Inne pody tak, jak liczy budżet: stary pod w pracy (zaplecze 8 + sklepy 5 + blokady 1), kopia zapasowa i 2 kończące się (zaplecze 2 + blokady 1).
  for(let i=0;i<b.pod;i++)await polacz('stary-pod');
  await polacz('kopia');
  for(let i=0;i<2*b.konczacy;i++)await polacz('konczacy-pod');
  // Nowy pod (ten proces): sklepy pierwsze, start schematu, szczyt zaplecza i przebieg workera jednej kopii.
  utrzymujSklepy();
  await initDb();
  const zaplecze=await Promise.allSettled(Array.from({length:poolConfig('zaplecze').max},()=>baza().query('SELECT pg_sleep(0.05)')));
  expect(await jednaKopia({klucz:[982799,90]},async()=>{await sleep(50);return 'ok';})).toEqual({ran:true,value:'ok'});
  for(let i=0;i<100&&!stanSklepow().gotowe;i++)await sleep(20);
  expect(stanSklepow()).toMatchObject({gotowe:true,polaczone:poolConfig('sklepy').max});
  expect(zaplecze.filter(r=>r.status==='rejected')).toEqual([]);
  const ruch=await ruchSklepow(500);
  expect(ruch.errors).toEqual([]);expect(ruch.done).toBeGreaterThan(50);
  const n=await wBazie();
  // Całość (z połączeniem testu) w 37 dla aplikacji, z zapasem z budzet(): 2 × 14 + 1 + 2 × 3 = 35.
  expect(b.zKonczacymi[2]).toEqual({konczace:2,razem:35,zapas:2});
  expect(n.razem).toBeLessThanOrEqual(WOLNE_W_BAZIE);
  expect(otwartePolaczenia()).toEqual({zaplecze:poolConfig('zaplecze').max,sklepy:poolConfig('sklepy').max,blokady:1});
 },30000);

 it('baza pełniejsza niż budżet (kolejne kończące się pody): nowy pod bez kompletu nie jest gotowy, a sklepy nie dostają błędu; komplet po zwolnieniu miejsca, potem pełna baza i zerwane połączenie sklepów — dalej bez błędów',async ctx=>{
  if(maxConnections>60)ctx.skip();
  // Zostają 3 miejsca: pula sklepów weźmie je wszystkie, a do kompletu (5) brakuje 2.
  await zapelnij(3);
  utrzymujSklepy();
  for(let i=0;i<100&&stanSklepow().polaczone<3;i++)await sleep(20);
  await sleep(300);
  expect(stanSklepow()).toMatchObject({gotowe:false,polaczone:3,max:5});
  // Gdyby ruch jednak przyszedł (np. bezpośrednio na pod): żądania czekają na otwarte połączenia, nie otwierają nowych — bez 53300.
  const przedKompletem=await ruchSklepow(800);
  expect(przedKompletem.errors).toEqual([]);expect(przedKompletem.done).toBeGreaterThan(30);
  // Zaplecze nowego poda przy pełnej bazie dostaje odmowę — brak trafia tylko w nie.
  const z=await baza().query('SELECT 1').then(()=>'ok',e=>(e as {code?:string}).code);
  expect(z).toBe('53300');
  expect(stanSklepow().gotowe).toBe(false);
  // Kończący się pod znika: miejsce wraca, pula sklepów dobiera komplet sama, pod jest gotowy.
  await zamknij(3);
  for(let i=0;i<200&&!stanSklepow().gotowe;i++)await sleep(25);
  expect(stanSklepow()).toMatchObject({gotowe:true,polaczone:5});
  // Inny pod zaraz zajmuje wolne miejsca: baza znów pełna. Gotowość odpowiada od razu, także przy pełnej, zajętej puli sklepów.
  await zapelnij(0);
  const dlugie=Array.from({length:8},()=>sklepy(()=>baza().query('SELECT pg_sleep(0.6)')));
  await sleep(100);
  const t=performance.now(),stan=stanSklepow(),ms=performance.now()-t;
  expect(stan).toMatchObject({gotowe:true,zajete:5,kolejka:3});expect(ms).toBeLessThan(5);
  await Promise.all(dlugie);
  const pelna=await ruchSklepow(800);
  expect(pelna.errors).toEqual([]);expect(pelna.done).toBeGreaterThan(50);
  // Zerwane połączenie sklepów przy pełnej bazie: żądania idą na pozostałych 4, pod zostaje gotowy, a dobieranie czeka na miejsce.
  const pid=(await admin.query("SELECT pid FROM pg_stat_activity WHERE application_name='dropshipping-ai-sklepy' AND datname=current_database() LIMIT 1")).rows[0].pid;
  await admin.query('SELECT pg_terminate_backend($1)',[pid]);
  for(let i=0;i<50;i++){try{await polacz('inny-pod-zapas');break;}catch{await sleep(5);}}
  // Zapytanie, które trafi na zerwane połączenie, zanim pula je usunie, dostaje 57P01 (jak przy restarcie bazy) — czekamy, aż pula je usunie.
  for(let i=0;i<100&&stanSklepow().polaczone>4;i++)await sleep(10);
  const poZerwaniu=await ruchSklepow(800);
  expect(poZerwaniu.errors).toEqual([]);expect(poZerwaniu.done).toBeGreaterThan(50);
  // Miejsce po zerwanym połączeniu bierze inny pod (albo dobieranie sklepów, gdy zdąży pierwsze) — pod dalej jest gotowy.
  expect(stanSklepow().gotowe).toBe(true);expect(stanSklepow().polaczone).toBeGreaterThanOrEqual(4);
  await zamknij(1);
  for(let i=0;i<200&&stanSklepow().polaczone<5;i++)await sleep(25);
  expect(stanSklepow().polaczone).toBe(5);
 },40000);

 it('limit startu schematu obejmuje czekanie na blokadę (982771,1) innego poda',async ctx=>{
  if(maxConnections>60)ctx.skip();
  const other=await polacz('inny-pod-schemat');
  await other.query('SELECT pg_advisory_lock(982771,1)');
  const t=Date.now();
  const r=await initDb({deadlineMs:300,force:true}).then(()=>null,e=>e);
  expect(r).toBeInstanceOf(LimitStartuSchematu);expect((r as Error).message).toContain('limit 0.3 s');
  expect(Date.now()-t).toBeLessThan(1500);
  await other.query('SELECT pg_advisory_unlock(982771,1)');
 });

 it('limit startu schematu obejmuje ponawianie połączenia przy pełnej bazie (53300)',async ctx=>{
  if(maxConnections>60)ctx.skip();
  await zapelnij(0);
  const t=Date.now();
  const r=await initDb({deadlineMs:600,connectDelays:Array(20).fill(100)}).then(()=>null,e=>e);
  expect((r as {code?:string}).code).toBe('53300');
  expect(Date.now()-t).toBeLessThan(1500);
 });
});
