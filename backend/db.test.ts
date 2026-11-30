// Start poda bez restartu kontenera: pierwsze połączenie z bazą ponawiane przy błędach połączenia, inne błędy od razu.
import {afterEach,describe,expect,it,vi} from 'vitest';
import {bladBazy,budzet,connectWithRetry,connectionError,poolConfig,shutdownConfig} from './db';

const fail=(code:string)=>Object.assign(new Error(`connect ${code} 203.0.113.12:5432`),{code});

describe('pierwsze połączenie z bazą',()=>{
  it('ECONNREFUSED przy starcie: kolejne próby z rosnącym odstępem i logiem, potem połączenie',async()=>{
    const waits:number[]=[],logs:string[]=[];let n=0;
    const client=await connectWithRetry(async()=>{n++;if(n<4)throw fail('ECONNREFUSED');return 'client';},{sleep:async ms=>{waits.push(ms);},log:l=>logs.push(l)});
    expect(client).toBe('client');
    expect(n).toBe(4);
    expect(waits).toEqual([500,1000,2000]);
    expect(logs).toHaveLength(3);
    // Zdarzenie JSON (B-15): osobne pola, bez adresu bazy z treści błędu.
    expect(JSON.parse(logs[0])).toEqual({zdarzenie:'polaczenie_ponowienie',proba:1,z:9,kod:'ECONNREFUSED',blad:'connect ECONNREFUSED <adres>',za_ms:500});
    expect(logs.join('\n')).not.toContain('203.0.113.12');
  });
  it('błędy połączenia: kody sieci, DNS, „database system is starting up” i AggregateError z kilku adresów',()=>{
    for(const code of ['ECONNREFUSED','ETIMEDOUT','ENOTFOUND','EAI_AGAIN','57P03'])expect(connectionError(fail(code))).toBe(true);
    expect(connectionError(new AggregateError([fail('ECONNREFUSED'),fail('ECONNREFUSED')]))).toBe(true);
    expect(connectionError(Object.assign(new Error('password authentication failed for user "postgres"'),{code:'28P01'}))).toBe(false);
    expect(connectionError(Object.assign(new Error('syntax error'),{code:'42601'}))).toBe(false);
    expect(connectionError(new AggregateError([]))).toBe(false);
    expect(connectionError(null)).toBe(false);
  });
  it('osobne pule: pełna baza (53300) i limit nawiązania połączenia puli też są błędem połączenia przy starcie',()=>{
    expect(connectionError(Object.assign(new Error('sorry, too many clients already'),{code:'53300'}))).toBe(true);
    expect(connectionError(new Error('Connection terminated due to connection timeout',{cause:new Error('Connection terminated unexpectedly')}))).toBe(true);
    // Kolejka do pełnej puli to nie błąd połączenia: zapytanie zgłasza go dalej, jak każdy inny.
    expect(connectionError(new Error('timeout exceeded when trying to connect'))).toBe(false);
  });
  it('inny błąd (np. złe hasło) — bez ponowień, jak dotąd',async()=>{
    let n=0;const waits:number[]=[];
    await expect(connectWithRetry(async()=>{n++;throw Object.assign(new Error('password authentication failed'),{code:'28P01'});},{sleep:async ms=>{waits.push(ms);},log:()=>{}})).rejects.toThrow('password authentication failed');
    expect(n).toBe(1);expect(waits).toEqual([]);
  });
  it('termin (doKiedy): próba, która by go przekroczyła, nie rusza — zostaje ostatni błąd (limit startu schematu)',async()=>{
    let n=0,t=0;const waits:number[]=[];
    await expect(connectWithRetry(async()=>{n++;throw fail('53300');},{sleep:async ms=>{waits.push(ms);t+=ms;},now:()=>t,doKiedy:2000,log:()=>{}})).rejects.toThrow('53300');
    expect(waits).toEqual([500,1000]);expect(n).toBe(3);
  });
  it('baza niedostępna dłużej niż limit: po ostatniej próbie zostaje błąd połączenia (ok. 60 s łącznie)',async()=>{
    let n=0;const waits:number[]=[];
    await expect(connectWithRetry(async()=>{n++;throw fail('ECONNREFUSED');},{sleep:async ms=>{waits.push(ms);},log:()=>{}})).rejects.toThrow('ECONNREFUSED');
    expect(n).toBe(9);
    expect(waits.reduce((a,b)=>a+b,0)).toBe(60500);
  });
});

describe('rozmiary pul',()=>{
  afterEach(()=>{vi.unstubAllEnvs();});
  it('domyślnie zaplecze 8 bez limitu zapytania, sklepy 5 stałych połączeń (min = max) z limitem zapytania 15 s, blokady 1 — pod 14',()=>{
    expect(poolConfig('zaplecze')).toEqual({max:8,min:0,waitMs:15000,statementTimeoutMs:0,applicationName:'dropshipping-ai-zaplecze'});
    expect(poolConfig('sklepy')).toEqual({max:5,min:5,waitMs:10000,statementTimeoutMs:15000,applicationName:'dropshipping-ai-sklepy'});
    expect(budzet().pod).toBe(14);
  });
  it('budżet (druga runda): 2 pody w pracy + kopia + kończące się pody — zapas do 2 kończących się, przy 3 brak 1',()=>{
    expect(shutdownConfig()).toEqual({max:2,idleMs:1000,waitMs:60000});
    const b=budzet();
    expect(b).toMatchObject({pod:14,konczacy:3,kopia:1,wolne:37,normalnie:15,wdrozenie:29,konczaceZZapasem:2});
    expect(b.zKonczacymi).toEqual([{konczace:0,razem:29,zapas:8},{konczace:1,razem:32,zapas:5},{konczace:2,razem:35,zapas:2},{konczace:3,razem:38,zapas:-1}]);
    // Dotychczasowy rachunek (16 na pod, 4 na kończący się): 1 kończący się — 37/37 (zapas 0), 2 — 41.
    vi.stubEnv('DB_POOL_MAX','10');vi.stubEnv('DB_POOL_SHUTDOWN_MAX','3');
    expect(budzet().zKonczacymi.slice(1,3)).toEqual([{konczace:1,razem:37,zapas:0},{konczace:2,razem:41,zapas:-4}]);
  });
  it('rozmiar wyłączającego się poda z env; kolejka nie krótsza niż w pracy',()=>{
    vi.stubEnv('DB_POOL_SHUTDOWN_MAX','1');vi.stubEnv('DB_POOL_SHUTDOWN_WAIT_MS','1000');vi.stubEnv('DB_POOL_WAIT_MS','20000');
    expect(shutdownConfig()).toEqual({max:1,idleMs:1000,waitMs:20000});
  });
  it('rozmiary z env bez wydania; nieprawidłowa wartość — domyślna; sklepy zawsze min = max',()=>{
    vi.stubEnv('DB_POOL_MAX','6');vi.stubEnv('DB_STORE_POOL_MAX','1');vi.stubEnv('DB_STORE_POOL_WAIT_MS','abc');
    expect(poolConfig('zaplecze').max).toBe(6);
    expect(poolConfig('sklepy')).toMatchObject({max:1,min:1,waitMs:10000});
  });
});

describe('log bazy bez adresów i haseł (B-15)',()=>{
  it('adres połączenia, IP, host:port i hasło z treści błędu są ukryte; kod błędu osobno',()=>{
    expect(bladBazy(Object.assign(new Error('connect ECONNREFUSED 203.0.113.12:5432'),{code:'ECONNREFUSED'}))).toEqual({kod:'ECONNREFUSED',blad:'connect ECONNREFUSED <adres>'});
    expect(bladBazy(new Error('getaddrinfo ENOTFOUND db.internal.example'))).toEqual({kod:null,blad:'getaddrinfo ENOTFOUND <adres>'});
    expect(bladBazy(new Error('bad url postgres://app:tajne@postgresql:5432/db password=tajne2')).blad).toBe('bad url <adres bazy> password=<ukryte>');
    expect(bladBazy(new AggregateError([Object.assign(new Error('connect ECONNREFUSED [::1]:5432'),{code:'ECONNREFUSED'})]))).toEqual({kod:'ECONNREFUSED',blad:'connect ECONNREFUSED <adres>'});
    expect(bladBazy(Object.assign(new Error('sorry, too many clients already'),{code:'53300'}))).toEqual({kod:'53300',blad:'sorry, too many clients already'});
  });
});
