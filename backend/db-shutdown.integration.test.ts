// Wyłączający się pod na prawdziwym PostgreSQL: po sygnale zamknięcia i końcu trwających żądań HTTP pod zamyka pulę
// sklepów i schodzi do 2 połączeń zaplecza (połączenie blokad tylko na czas przebiegu workera jednej kopii), a trwająca praca —
// także z serią równoległych zapytań i transakcjami — kończy się bez błędu.
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {createServer,request} from 'node:http';
import {once} from 'node:events';
import pg from 'pg';
import {baza,closeDb,initDb,jednaKopia,oddajPolaczenia,otwartePolaczenia,rozgrzejSklepy,shutdownConfig,sklepy} from './db';
import {wylaczPoda} from './shutdown';

const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
type Sample={at:number;zaplecze:number;sklepy:number;blokady:number};

describe.skipIf(!process.env.TEST_DATABASE_URL)('wyłączający się pod oddaje połączenia z bazą',()=>{
 let admin:pg.Client,since:Date;
 // Połączenia tego testu w bazie (pg_stat_activity), po nazwie aplikacji; starsze (z innych plików testów) pomijamy.
 const inDb=async():Promise<Omit<Sample,'at'>>=>{
  const rows=(await admin.query(`SELECT application_name AS name,count(*)::int AS n FROM pg_stat_activity
   WHERE datname=current_database() AND application_name LIKE 'dropshipping-ai-%' AND backend_start>=$1 GROUP BY 1`,[since])).rows;
  const n=(name:string)=>rows.find(r=>r.name===name)?.n??0;
  return {zaplecze:n('dropshipping-ai-zaplecze'),sklepy:n('dropshipping-ai-sklepy'),blokady:n('dropshipping-ai-blokady')};
 };
 beforeAll(async()=>{
  process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;await closeDb();
  admin=new pg.Client({connectionString:process.env.TEST_DATABASE_URL,application_name:'test-admin'});await admin.connect();
  since=(await admin.query('SELECT now() AS t')).rows[0].t;
  await initDb();
 });
 afterAll(async()=>{await closeDb();await admin?.end();});

 it('po SIGTERM: trwające żądanie sklepu kończy się, potem sklepy 0, zaplecze ≤ 2, blokady tylko na czas przebiegu; praca kończy się bez błędu',async()=>{
  // Pod w pracy: 5 stałych połączeń sklepów, zaplecze po szczycie (8 naraz), połączenie blokad po przebiegu workera jednej kopii.
  await rozgrzejSklepy();
  await Promise.all(Array.from({length:8},()=>baza().query('SELECT pg_sleep(0.05)')));
  expect((await jednaKopia({klucz:[982799,1]},async()=>'ok'))).toEqual({ran:true,value:'ok'});
  expect(await inDb()).toEqual({zaplecze:8,sklepy:5,blokady:1});

  const server=createServer((req,res)=>{
   void sklepy(async()=>(await baza().query("SELECT pg_sleep(0.4),current_setting('application_name') AS name")).rows[0].name as string)
    .then(name=>{res.writeHead(200,{'content-type':'text/plain'});res.end(name);},error=>{res.writeHead(500);res.end(String(error));});
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const port=(server.address() as {port:number}).port;

  // Trwająca praca: worker jednej kopii (~1 s) i sesja (~3 s) — co 100 ms seria 5 równoległych zapytań i transakcja.
  const errors:string[]=[];let operations=0;
  const singleton=jednaKopia({klucz:[982799,2]},async()=>{for(let i=0;i<10;i++){await baza().query('SELECT 1');operations++;await sleep(100);}return 'gotowe';});
  let singletonDone=0;void singleton.then(()=>{singletonDone=Date.now();});
  const session=(async()=>{
   const until=Date.now()+3000;
   while(Date.now()<until){
    await Promise.all(Array.from({length:5},()=>baza().query('SELECT pg_sleep(0.02)').then(()=>{operations++;},e=>{errors.push(String(e));})));
    const c=await baza().connect();
    try{await c.query('BEGIN');await c.query('SELECT 1');await c.query('COMMIT');operations++;}catch(e){errors.push(String(e));await c.query('ROLLBACK').catch(()=>{});}finally{c.release();}
    await sleep(100);
   }
   return 'sesja zakończona';
  })();
  // Żądanie sklepu w trakcie, gdy przychodzi sygnał zamknięcia.
  const response=new Promise<{status:number;body:string}>((resolve,reject)=>{
   request({host:'127.0.0.1',port,path:'/sklep'},res=>{let body='';res.on('data',d=>{body+=d;});res.on('end',()=>resolve({status:res.statusCode??0,body}));}).on('error',reject).end();
  });
  await sleep(100);

  const logs:string[]=[],started=Date.now();let shrunkAt=0,sessionDone=0;void session.then(()=>{sessionDone=Date.now();});
  const stopped=wylaczPoda({server,workers:[()=>session,()=>singleton],drainMs:5000,log:line=>{logs.push(line);if(JSON.parse(line).zdarzenie==='pod_wylacza_sie')shrunkAt=Date.now();}});
  const samples:Sample[]=[];let watching=true;
  const watcher=(async()=>{while(watching){samples.push({at:Date.now(),...await inDb()});await sleep(50);}})();

  // Trwające żądanie sklepu skończyło się na puli sklepów, mimo sygnału.
  expect(await response).toEqual({status:200,body:'dropshipping-ai-sklepy'});
  expect(await session).toBe('sesja zakończona');
  expect(await singleton).toEqual({ran:true,value:'gotowe'});
  await stopped;watching=false;await watcher;

  // Praca nie dostała ani jednego błędu, choć seria 5 równoległych zapytań jest większa niż 2 połączenia.
  expect(errors).toEqual([]);
  expect(operations).toBeGreaterThan(100);
  // Log jako zdarzenia JSON (B-15): osobne pola zamiast zdań.
  const events=logs.map(l=>JSON.parse(l));
  expect(events.find(e=>e.zdarzenie==='pod_wylacza_sie')).toMatchObject({zadania_http:'zakonczone',sklepy:0,zaplecze_max:shutdownConfig().max,po_ms:expect.any(Number)});
  expect(events.at(-1)).toMatchObject({zdarzenie:'pod_wylaczony',po_s:expect.any(Number)});
  // Połączenia oddane zaraz po końcu żądania sklepu (0,4 s), a nie po końcu pracy — sesja pracowała potem jeszcze ponad 1,5 s.
  expect(shrunkAt-started).toBeLessThan(1000);
  expect(sessionDone-shrunkAt).toBeGreaterThan(1500);
  expect(samples[0]).toMatchObject({sklepy:5});expect(samples[0].zaplecze).toBeGreaterThanOrEqual(5);
  // Od chwili na oddanie połączeń wypożyczonych w momencie zmniejszenia do końca pracy:
  const settled=samples.filter(s=>s.at>shrunkAt+500&&s.at<sessionDone);
  expect(settled.length).toBeGreaterThan(15);
  for(const s of settled){expect(s.sklepy).toBe(0);expect(s.zaplecze).toBeLessThanOrEqual(2);expect(s.blokady).toBeLessThanOrEqual(1);}
  expect(Math.max(...settled.map(s=>s.zaplecze))).toBeGreaterThan(0);
  // Połączenie blokad zamyka się, gdy przebieg workera jednej kopii się skończy (sesja pracuje dalej bez niego).
  const afterSingleton=settled.filter(s=>s.at>singletonDone+300);
  expect(afterSingleton.length).toBeGreaterThan(10);
  for(const s of afterSingleton)expect(s.blokady).toBe(0);
  expect(Math.max(...settled.map(s=>s.zaplecze+s.sklepy+s.blokady))).toBeLessThanOrEqual(3);
  // Po wyłączeniu nic nie zostaje.
  expect(otwartePolaczenia()).toEqual({zaplecze:0,sklepy:0,blokady:0});
  await sleep(200);
  expect(await inDb()).toEqual({zaplecze:0,sklepy:0,blokady:0});
 },20000);

 it('zmniejszenie w szczycie: 6 połączeń zajętych i ciągła praca po 6 naraz — pula schodzi do 2 i zostaje, a każde zapytanie się kończy',async()=>{
  since=(await admin.query('SELECT now() AS t')).rows[0].t;
  const errors:string[]=[];let done=0,working=true;
  // Ciągła praca: 6 równoległych zapytań, każde zaraz po poprzednim — połączenia byłyby brane ponownie przed 1 s bezczynności.
  const lanes=Array.from({length:6},()=>(async()=>{while(working){await baza().query('SELECT pg_sleep(0.03)').then(()=>{done++;},e=>{errors.push(String(e));});}})());
  await sleep(300);
  expect(otwartePolaczenia().zaplecze).toBe(6);
  await oddajPolaczenia();
  const samples:{at:number;pool:number;db:number}[]=[],t0=Date.now();
  while(Date.now()-t0<2000){samples.push({at:Date.now()-t0,pool:otwartePolaczenia().zaplecze,db:(await inDb()).zaplecze});await sleep(50);}
  working=false;await Promise.all(lanes);
  expect(errors).toEqual([]);
  expect(done).toBeGreaterThan(60);
  const later=samples.filter(s=>s.at>500);
  for(const s of later){expect(s.pool).toBeLessThanOrEqual(2);expect(s.db).toBeLessThanOrEqual(2);}
  // Pula nie spadła do zera w trakcie pracy — praca szła na 2 połączeniach.
  expect(Math.min(...later.map(s=>s.pool))).toBeGreaterThan(0);
  await closeDb();
 },20000);
});
