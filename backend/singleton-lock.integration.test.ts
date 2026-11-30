// Workery jednej kopii na wspólnym połączeniu blokad poda (db.ts SesjaBlokad) na prawdziwym PostgreSQL: dwa pody nigdy
// nie pracują naraz tym samym workerem (także pod ze starszym kodem w trakcie wdrożenia), w jednym podzie poczta i agent domen oraz
// start sklepów i odbiór kopii już się nie blokują, a baza nie dostaje „you don't own a lock” (ostrzeżenie co ~30 s w logu).
import {afterAll,afterEach,beforeAll,describe,expect,it,vi} from 'vitest';
import pg from 'pg';
import {baza,closeDb,initDb,jednaKopia,poKolei,SesjaBlokad,type Blokada} from './db';
import {INBOX_LOCK} from './store-inbox';
import {DOMAIN_AGENT_LOCK} from './store-domain-agent';
import {LAUNCH_LOCK} from './store-launch';
import {COPY_RECONCILE_LOCK} from './copy-reconcile';
import {COPY_ANALYSIS_LOCK} from './copy-provider-recovery';
import {AUTOPILOT_LOCK} from './product-autopilot';
import {REGENERATION_QUEUE_LOCK} from './own/regeneration-queue';
import {COMMERCE_LOCK} from './commerce-worker';

const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
const WORKERS:Record<string,Blokada>={poczta:INBOX_LOCK,domeny:DOMAIN_AGENT_LOCK,start:LAUNCH_LOCK,odbior:COPY_RECONCILE_LOCK,analizy:COPY_ANALYSIS_LOCK,
 autopilot:AUTOPILOT_LOCK,odnowienia:REGENERATION_QUEUE_LOCK,sprzedaz:{klucz:COMMERCE_LOCK}};

describe.skipIf(!process.env.TEST_DATABASE_URL)('workery jednej kopii na wspólnym połączeniu blokad',()=>{
 const url=()=>process.env.TEST_DATABASE_URL;
 const logs:string[]=[];
 const log=(nazwa:string,pola:Record<string,unknown>)=>{logs.push(`${nazwa} ${JSON.stringify(pola)}`);};
 const pod=()=>new SesjaBlokad(url,log);
 let admin:pg.Client;
 const lockHolders=async(k:readonly [number,number])=>(await admin.query(`SELECT a.application_name AS name,a.pid FROM pg_locks l JOIN pg_stat_activity a USING(pid)
  WHERE l.locktype='advisory' AND l.granted AND l.classid=$1 AND l.objid=$2 AND l.objsubid=2`,[k[0],k[1]])).rows as {name:string;pid:number}[];
 beforeAll(async()=>{
  process.env.DATABASE_URL=url();await closeDb();await initDb();
  admin=new pg.Client({connectionString:url(),application_name:'test-admin'});await admin.connect();
 });
 afterEach(()=>{vi.unstubAllEnvs();});
 afterAll(async()=>{await admin?.end();await closeDb();});

 it('każdy worker ma własny klucz; dawne klucze to tylko te dzielone dotąd (43 poczta/domeny, 42 start/odbiór)',()=>{
  const own=Object.values(WORKERS).map(b=>b.klucz.join(','));
  expect(new Set(own).size).toBe(own.length);
  expect(DOMAIN_AGENT_LOCK).toEqual({klucz:[982771,46],dawne:[[982771,43]]});
  expect(COPY_RECONCILE_LOCK).toEqual({klucz:[982771,45],dawne:[[982771,42]]});
  expect(INBOX_LOCK.klucz).toEqual([982771,43]);expect(LAUNCH_LOCK.klucz).toEqual([982771,42]);
 });

 it('dwa pody naraz, każdy worker w pętli: nigdy dwa przebiegi tego samego workera jednocześnie, a oba pody dostają swoje przebiegi',async()=>{
  logs.length=0;
  const pods=[pod(),pod()];
  const active=new Map<string,number>(),max=new Map<string,number>(),runs=new Map<string,Set<number>>();
  const until=Date.now()+2500;
  await Promise.all(Object.entries(WORKERS).flatMap(([name,b])=>pods.map(async(p,i)=>{
   while(Date.now()<until){
    const r=await jednaKopia(b,async()=>{
     active.set(name,(active.get(name)??0)+1);max.set(name,Math.max(max.get(name)??0,active.get(name)!));
     (runs.get(name)??runs.set(name,new Set()).get(name)!).add(i);
     await sleep(15+Math.random()*25);
     active.set(name,active.get(name)!-1);
    },p);
    await sleep(r.ran?30:5+Math.random()*10);
   }
  })));
  for(const name of Object.keys(WORKERS)){expect(max.get(name),name).toBe(1);expect([...runs.get(name)!].sort(),name).toEqual([0,1]);}
  // Każdy pod ma jedno połączenie z bazą na wszystkie blokady, a po przebiegach nie trzyma żadnej.
  expect(pods.map(p=>p.polaczenia)).toEqual([1,1]);
  expect((await admin.query("SELECT count(*)::int AS n FROM pg_locks WHERE locktype='advisory' AND granted")).rows[0].n).toBe(0);
  expect(logs).toEqual([]);
  await Promise.all(pods.map(p=>p.zamknij()));
 });

 it('w jednym podzie poczta i agent domen pracują naraz, start sklepów i odbiór kopii też; drugi przebieg tego samego workera — nie',async()=>{
  logs.length=0;const p=pod();let release!:()=>void;const gate=new Promise<void>(r=>{release=r;});
  const running=[INBOX_LOCK,DOMAIN_AGENT_LOCK,LAUNCH_LOCK,COPY_RECONCILE_LOCK].map(b=>jednaKopia(b,()=>gate,p));
  await sleep(100);
  expect(p.trwajace.sort()).toEqual(['982771:42','982771:43','982771:45','982771:46']);
  expect(await jednaKopia(INBOX_LOCK,async()=>'drugi',p)).toEqual({ran:false});
  expect(await jednaKopia(COPY_RECONCILE_LOCK,async()=>'drugi',p)).toEqual({ran:false});
  // Klucze dawne serwer ma raz (licznik w procesie), a zwalnia je ostatni przebieg.
  expect((await lockHolders([982771,43])).length).toBe(1);
  release();await Promise.all(running);
  expect((await admin.query("SELECT count(*)::int AS n FROM pg_locks WHERE locktype='advisory' AND granted")).rows[0].n).toBe(0);
  expect(logs).toEqual([]);
  await p.zamknij();
 });

 it('pod ze starszym kodem (osobne połączenie na blokadę, dawne klucze) w trakcie wdrożenia: nowy nie rusza jego workerów i odwrotnie',async()=>{
  logs.length=0;const p=pod();
  const old=new pg.Client({connectionString:url(),application_name:'dropshipping-ai-zaplecze'});await old.connect();
  const notices:string[]=[];old.on('notice',n=>notices.push(n.message??''));
  try{
   // Stary pod: poczta (43) i start sklepów (42) w trakcie przebiegu.
   await old.query('SELECT pg_advisory_lock(982771,43),pg_advisory_lock(982771,42)');
   for(const b of [INBOX_LOCK,DOMAIN_AGENT_LOCK,LAUNCH_LOCK,COPY_RECONCILE_LOCK])expect(await jednaKopia(b,async()=>'nowy',p)).toEqual({ran:false});
   await old.query('SELECT pg_advisory_unlock(982771,43),pg_advisory_unlock(982771,42)');
   // Nowy pod: agent domen i odbiór kopii w trakcie — stary nie weźmie ani swojego agenta domen/poczty (43), ani startu/odbioru (42).
   let release!:()=>void;const gate=new Promise<void>(r=>{release=r;});
   const running=[DOMAIN_AGENT_LOCK,COPY_RECONCILE_LOCK].map(b=>jednaKopia(b,()=>gate,p));
   await sleep(100);
   expect((await old.query('SELECT pg_try_advisory_lock(982771,43) AS a,pg_try_advisory_lock(982771,42) AS b')).rows[0]).toEqual({a:false,b:false});
   release();await Promise.all(running);
   expect((await old.query('SELECT pg_try_advisory_lock(982771,43) AS a,pg_try_advisory_lock(982771,42) AS b')).rows[0]).toEqual({a:true,b:true});
   await old.query('SELECT pg_advisory_unlock(982771,43),pg_advisory_unlock(982771,42)');
   expect(notices).toEqual([]);
   // Kontrola: zwolnienie niewziętej blokady daje to ostrzeżenie, które dotąd szło do logu bazy co ~30 s — tu je widać.
   await old.query('SELECT pg_advisory_unlock(982771,43)');await sleep(50);
   expect(notices).toEqual(["you don't own a lock of type ExclusiveLock"]);
  }finally{await old.end();await p.zamknij();}
  expect(logs).toEqual([]);
 });

 it('utrata połączenia blokad w trakcie przebiegu: sesja łączy się ponownie, ale nie bierze blokady z powrotem — znacznik przebiegu trzyma drugi pod, dopóki przebieg trwa',async()=>{
  logs.length=0;const a=pod(),b=pod();let release!:()=>void;const gate=new Promise<void>(r=>{release=r;});
  const running=jednaKopia(AUTOPILOT_LOCK,()=>gate,a);
  await sleep(100);
  const [before]=await lockHolders(AUTOPILOT_LOCK.klucz as [number,number]);
  expect(before.name).toBe('dropshipping-ai-blokady');
  await admin.query('SELECT pg_terminate_backend($1)',[before.pid]);
  await sleep(200);
  // Blokada doradcza zniknęła razem z połączeniem, ale drugi pod nie wchodzi: znacznik przebiegu jest świeży.
  for(let i=0;i<5;i++){expect(await jednaKopia(AUTOPILOT_LOCK,async()=>'drugi pod',b)).toEqual({ran:false});await sleep(50);}
  release();await running;
  expect(await jednaKopia(AUTOPILOT_LOCK,async()=>'drugi pod',b)).toEqual({ran:true,value:'drugi pod'});
  expect(logs.some(l=>l.startsWith('blokady_polaczenie_zamkniete'))).toBe(true);
  expect(logs.some(l=>l.startsWith('przebieg_przerwany'))).toBe(true);
  expect(logs.filter(l=>l.includes('ostrzezenie_bazy')||l.includes('nie był wzięty'))).toEqual([]);
  expect((await admin.query("SELECT count(*)::int AS n FROM app_jedna_kopia WHERE klucz='982771:25'")).rows[0].n).toBe(0);
  await Promise.all([a.zamknij(),b.zamknij()]);
 });

 // Zerwanie połączenia blokad zdejmowało blokady wszystkim workerom jednej kopii naraz, a trwające
 // przebiegi leciały dalej — drugi pod zaczynał ten sam worker obok (maxConcurrent 2, log „trwający przebieg kończy się bez niej”).
 for(const [opis,reconnect] of [['pod A łączy się ponownie',true],['pod A nie może się połączyć ponownie (znacznik wygasa)',false]] as const){
  it(`po zerwaniu połączenia blokad nigdy dwa przebiegi naraz: przebieg A przerywa się przed kolejnym zapisem, B zaczyna dopiero po jego końcu — ${opis}`,async()=>{
   vi.stubEnv('DB_LOCK_MARKER_TTL_S','2');
   logs.length=0;let urlA=url();
   const a=new SesjaBlokad(()=>urlA,log),b=pod(),K:Blokada={klucz:[982799,reconnect?77:78]};
   let active=0,max=0,aSteps=0,aEnded=0,bFirst=0,bRuns=0,stop=false;
   const enter=()=>{active++;max=Math.max(max,active);};
   const first=jednaKopia(K,async()=>{
    enter();
    try{for(let i=0;i<40;i++){await baza().query('SELECT 1');aSteps++;await sleep(50);}return 'a';}
    finally{active--;aEnded=Date.now();}
   },a);
   while(aSteps<3)await sleep(10);
   // Drugi pod (od chwili, gdy A pracuje) próbuje co 5 ms.
   const second=(async()=>{while(!stop){await jednaKopia(K,async()=>{enter();bRuns++;bFirst||=Date.now();try{await sleep(30);}finally{active--;}},b);await sleep(5);}})();
   await sleep(50);
   const [holder]=await lockHolders(K.klucz as [number,number]);
   if(!reconnect)urlA='postgres://app:app@127.0.0.1:1/brak';
   const stepsAtKill=aSteps;
   await admin.query('SELECT pg_terminate_backend($1)',[holder.pid]);
   expect(await first).toEqual({ran:false,przerwany:true});
   // Najwyżej jedno zapytanie było w toku w chwili zerwania; kolejnego A już nie zrobił.
   expect(aSteps-stepsAtKill).toBeLessThanOrEqual(1);
   const until=Date.now()+8000;while(!bRuns&&Date.now()<until)await sleep(20);
   stop=true;await second;
   expect(bRuns).toBeGreaterThan(0);
   expect(max).toBe(1);
   expect(bFirst).toBeGreaterThanOrEqual(aEnded);
   expect(logs.some(l=>l.startsWith('przebieg_przerwany'))).toBe(true);
   await Promise.all([a.zamknij(),b.zamknij()]);
  },20000);
 }

 it('karta budowy (poKolei, klucz z tekstu przez hashtext): drugi czeka na swoją kolej bez połączenia z puli, a nie pracuje równolegle',async()=>{
  logs.length=0;const a=pod(),b=pod(),key:Blokada={klucz:[982772,'aaaa0000-produkt']};const order:string[]=[];
  const first=poKolei(key,async()=>{order.push('a start');await sleep(300);order.push('a koniec');return 'a';},{sesja:a});
  await sleep(50);
  const second=poKolei(key,async()=>{order.push('b start');return 'b';},{sesja:b,co:50});
  // Ten sam klucz co dotąd pg_advisory_lock(982772,hashtext(id)) — starszy kod też go widzi.
  expect((await admin.query("SELECT count(*)::int AS n FROM pg_locks WHERE locktype='advisory' AND granted AND classid=982772 AND objid::text::bigint=(hashtext('aaaa0000-produkt')::bigint & 4294967295)")).rows[0].n).toBe(1);
  expect(await Promise.all([first,second])).toEqual(['a','b']);
  expect(order).toEqual(['a start','a koniec','b start']);
  expect(logs).toEqual([]);
  await Promise.all([a.zamknij(),b.zamknij()]);
 });
});
