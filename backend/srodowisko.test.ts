import {afterAll,afterEach,beforeAll,beforeEach,expect,it,vi} from 'vitest';
import {fakeSrodowisko,type FakeSrodowisko} from './test-fixtures/srodowisko';
import {SrodowiskoBlad,artefakt,nowaSesja,plikiLancucha,srodowiskoPodpiete,stanLancucha,wiadomosc} from './srodowisko';
let fake:FakeSrodowisko;
const body={agent:'claude',model:'claude-opus-5-5',effort:'xhigh',prompt:'Zbuduj sklep',metadata:{build_id:'b',step:'build'}};
beforeAll(async()=>{fake=await fakeSrodowisko();});
afterAll(async()=>{await fake.close();});
beforeEach(()=>{vi.stubEnv('SRODOWISKO_URL',fake.url+'/');vi.stubEnv('SRODOWISKO_API_KEY',fake.apiKey);fake.calls.length=0;fake.failures.length=0;});
afterEach(()=>{vi.unstubAllEnvs();});
it('needs both URL and client key; requests carry the client key under /v1 with the Idempotency-Key',async()=>{
 expect(srodowiskoPodpiete()).toBe(true);
 const created=await nowaSesja('store:a:build:0',body);expect(created.status).toBe('queued');
 expect(fake.calls[0]).toMatchObject({method:'POST',path:'/v1/sessions',body});
 expect(fake.calls[0].headers).toMatchObject({authorization:`Bearer ${fake.apiKey}`,'idempotency-key':'store:a:build:0'});
 expect(await nowaSesja('store:a:build:0',body)).toEqual(created);expect(fake.sessions.size).toBe(1);
 vi.stubEnv('SRODOWISKO_API_KEY','');expect(srodowiskoPodpiete()).toBe(false);
 // Brak konfiguracji nie mija sam: jawny błąd, nie chwilowe nieprzyjęcie do ponawiania (bez zapasowej drogi).
 await expect(nowaSesja('store:x',body)).rejects.toMatchObject({status:0,code:'not_configured',chwilowy:false});
 expect(new SrodowiskoBlad('x',0).chwilowy).toBe(true);
});
it('reads the existing session instead of creating a second one when its key comes back with a refreshed body',async()=>{
 const created=await nowaSesja('store:b:build:0',body);
 expect(await nowaSesja('store:b:build:0',{...body,prompt:'Odświeżony kontekst'})).toEqual(created);
 expect(fake.calls.map(c=>c.method+' '+c.path)).toEqual(['POST /v1/sessions','POST /v1/sessions','GET /v1/sessions?idempotency_key=store%3Ab%3Abuild%3A0',`GET /v1/sessions/${created.session_id}`]);
});
it('keeps clear error codes: 4xx are final, 429/5xx and lost connections are temporary',async()=>{
 fake.failures.push({method:'POST',path:/^\/v1\/sessions$/,status:422,code:'validation_error',message:'timeout_sec must be an integer in 60..172800'});
 const final=await nowaSesja('store:c',body).catch(e=>e);
 expect(final).toBeInstanceOf(SrodowiskoBlad);expect(final.message).toBe('Środowisko wykonawcze HTTP 422 validation_error: timeout_sec must be an integer in 60..172800');expect(final.chwilowy).toBe(false);
 fake.failures.push({method:'POST',path:/^\/v1\/sessions$/,status:503,code:'unavailable',message:'restart'});
 expect((await nowaSesja('store:c',body).catch(e=>e)).chwilowy).toBe(true);
 vi.stubEnv('SRODOWISKO_URL','http://127.0.0.1:9');
 const lost=await nowaSesja('store:c',body).catch(e=>e);expect(lost.status).toBe(0);expect(lost.message).toContain('nieosiągalne (/sessions)');
});
it('maps the chain tail: a pending continuation keeps the step queued, the final run carries result, error code and files',async()=>{
 const created=await nowaSesja('store:d:build:0',body);
 const next=fake.autoResume(created.run_id,'rate_limit',{files:{'store-bundle.json':{version:1}}});
 let state=await stanLancucha(created.session_id,created.run_id);
 expect(state).toMatchObject({stan:'queued',przebieg:next.run_id,przebiegi:[created.run_id,next.run_id],wznowienie:'rate_limit',blad:null});
 const last=fake.autoResume(next.run_id,'timeout');
 fake.finish(last.run_id,{state:'interrupted',error:{code:'worker_lost',message:'Worker stopped heartbeating'}});
 state=await stanLancucha(created.session_id,created.run_id);
 expect(state).toMatchObject({stan:'interrupted',przebieg:last.run_id,proba:2,wznowienie:null,blad:{reason:'worker_lost',error_code:'worker_lost',error:'Worker stopped heartbeating'},artifacts_state:'complete'});
 const message=await wiadomosc(created.session_id,'store:d:build:0:resume:1',{prompt:'Kontynuuj',metadata:{step:'build'}});
 fake.finish(message.run_id,{state:'succeeded',result:'Paczka gotowa',files:{'self-check/hero desktop.png':'png'}});
 state=await stanLancucha(created.session_id,message.run_id);
 expect(state).toMatchObject({stan:'succeeded',odpowiedz:'Paczka gotowa',przebiegi:[message.run_id],pliki:[{nazwa:'self-check/hero desktop.png',bajtow:3}]});
 // Plik z wcześniejszego przebiegu tego samego łańcucha zostaje dostępny; najnowszy wygrywa.
 const chain=await nowaSesja('store:e:build:0',body),resumed=fake.autoResume(chain.run_id,'model_overloaded',{files:{'store-bundle.json':'old','notes.txt':'n'}});
 fake.finish(resumed.run_id,{state:'succeeded',files:{'store-bundle.json':'new'}});
 const files=await plikiLancucha(await stanLancucha(chain.session_id,chain.run_id));
 expect(Object.fromEntries(files)).toEqual({'store-bundle.json':resumed.run_id,'notes.txt':chain.run_id});
 expect(await (await artefakt(files.get('store-bundle.json')!,'store-bundle.json')).text()).toBe('new');
 expect(await (await artefakt(message.run_id,'self-check/hero desktop.png')).text()).toBe('png');
 expect(fake.calls.at(-1)!.path).toBe(`/v1/runs/${message.run_id}/artifacts/self-check/hero%20desktop.png`);
});
