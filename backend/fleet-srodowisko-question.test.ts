import {afterAll,afterEach,beforeAll,beforeEach,expect,it,vi} from 'vitest';
import {fakeSrodowisko,type FakeSrodowisko} from './test-fixtures/srodowisko';
import {pytanie,pytanieHttp,BRAK_SRODOWISKA} from './fleet';
import {BladFloty} from './flota-blad';
let fake:FakeSrodowisko;
beforeAll(async()=>{fake=await fakeSrodowisko();});
afterAll(async()=>{await fake.close();});
beforeEach(()=>{vi.stubEnv('SRODOWISKO_URL',fake.url);vi.stubEnv('SRODOWISKO_API_KEY',fake.apiKey);fake.calls.length=0;fake.failures.length=0;fake.queries(null);});
afterEach(()=>{vi.useRealTimers();vi.unstubAllEnvs();vi.unstubAllGlobals();});
const settle=async(p:Promise<any>)=>{let done=false,value:any,error:any;p.then(v=>{done=true;value=v;},e=>{done=true;error=e;});for(let i=0;i<200&&!done;i++)await vi.advanceTimersByTimeAsync(5_000);if(error)throw error;return value;};
it('asks the model through the environment quick query with the app model, images and schema, and returns the old answer shape',async()=>{
 fake.queries(()=>({text:'{"action":"finish"}',data:{action:'finish'}}));
 const out=await pytanie({prompt:'Decyzja',schema:{type:'object'},images:[{url:'data:image/jpeg;base64,AAAA'}],czekajSek:600,label:'AI krok 1'});
 expect(out).toMatchObject({dane:{action:'finish'},odpowiedz:'{"action":"finish"}',kosztUsd:null,model:'gpt-6.1-sol'});
 const post=fake.calls.find(c=>c.method==='POST'&&c.path==='/v1/queries')!;
 expect(post.body).toEqual({model:'gpt-6.1-sol',effort:'medium',prompt:'Decyzja',schema:{type:'object'},images:[{url:'data:image/jpeg;base64,AAAA'}],timeout_sec:600,metadata:{label:'AI krok 1'}});
 expect(post.headers['idempotency-key']).toMatch(/^pytanie-[0-9a-f-]{36}-1$/);
});
it('a missing JSON object is a known 422 for the caller to repair; a rejected request is a known 424',async()=>{
 fake.queries(()=>({state:'failed',text:'nie wiem',error:{code:'invalid_output',message:'no JSON',retryable:true}}));
 const bad=await pytanie({prompt:'x',schema:{type:'object'},label:'krok'}).catch(e=>e);
 expect(bad).toBeInstanceOf(BladFloty);expect(bad.kod).toBe(422);
 fake.queries(()=>({state:'failed',error:{code:'model_rejected',status:400,message:'bad image',retryable:false}}));
 const rejected=await pytanie({prompt:'x',label:'krok'}).catch(e=>e);
 expect(rejected.kod).toBe(424);expect(rejected.message).toContain('bad image');
});
it('passes role instructions separately from source material and honors the requested effort',async()=>{
 fake.queries(()=>({text:'{}',data:{ads:[]}}));
 const result=await pytanie({instructions:'Dobierz oprawę bez zmiany tekstu.',prompt:'Dane produktu',effort:'low',label:'Kompozycje'});
 const post=fake.calls.find(c=>c.method==='POST'&&c.path==='/v1/queries')!;
 expect(post.body).toMatchObject({model:'gpt-6.1-sol',effort:'low',instructions:'Dobierz oprawę bez zmiany tekstu.',prompt:'Dane produktu'});
 expect(result.effort).toBe('low');
});
it('an overloaded model is retried under a new key until it answers; the HTTP-shaped wrapper keeps the old contract',async()=>{
 vi.useFakeTimers();
 fake.queries((_body,key)=>key.endsWith('-1')?{state:'failed',error:{code:'model_error',status:503,message:'overloaded',retryable:true}}:{text:'{}',data:{ok:true}});
 expect(await settle(pytanieHttp({prompt:'x',schema:{type:'object'},label:'Ocena obrazów produktu'}))).toMatchObject({ok:true,status:200,data:{dane:{ok:true}}});
 expect(fake.calls.filter(c=>c.method==='POST').map(c=>c.headers['idempotency-key'].slice(-2))).toEqual(['-1','-2']);
});
it('environment unavailable before accepting: waits and resends under the SAME key; after 5 minutes a known 409 with nothing charged',async()=>{
 vi.useFakeTimers();fake.queries(()=>({text:'{}',data:{ok:true}}));
 fake.failures.push({method:'POST',path:/^\/v1\/queries$/,status:503,code:'unavailable',message:'API restarting'});
 expect(await settle(pytanie({prompt:'x',schema:{type:'object'},label:'krok'}))).toMatchObject({dane:{ok:true}});
 const keys=fake.calls.filter(c=>c.method==='POST').map(c=>c.headers['idempotency-key']);expect(keys).toHaveLength(2);expect(keys[1]).toBe(keys[0]);
 for(let i=0;i<40;i++)fake.failures.push({method:'POST',path:/^\/v1\/queries$/,status:503,code:'unavailable',message:'API restarting'});
 const err=await settle(pytanie({prompt:'x',label:'krok'})).catch(e=>e);
 expect(err).toBeInstanceOf(BladFloty);expect(err.kod).toBe(409);expect(err.message).toMatch(/^AI chwilowo nie przyjmuje zleceń .*Nic nie zlecono ani nie naliczono\.$/);
});
it('without the environment configured there is no fallback: a known 401 error and no HTTP call at all',async()=>{
 vi.stubEnv('SRODOWISKO_URL','');const f=vi.fn();vi.stubGlobal('fetch',f);
 const err=await pytanie({prompt:'x',label:'krok'}).catch(e=>e);
 expect(err).toBeInstanceOf(BladFloty);expect(err.kod).toBe(401);expect(err.message).toBe(BRAK_SRODOWISKA);
 expect(await pytanieHttp({prompt:'x',label:'Ocena obrazów produktu'})).toMatchObject({ok:false,status:401,blad:BRAK_SRODOWISKA});
 expect(f).not.toHaveBeenCalled();
});
it('a long author timeout is returned once with its query ID, without a second accepted model request or a no-charge claim',async()=>{
 fake.queries((_body,key)=>key.endsWith('-1')?{state:'failed',error:{code:'timeout',message:'Model did not answer within 300 s',retryable:true}}:{text:'{}',data:{ok:true}});
 const error=await pytanie({prompt:'Pełny projekt',effort:'xhigh',czekajSek:300,retryModelTimeout:false,label:'Autor'}).catch(e=>e);
 expect(error).toBeInstanceOf(BladFloty);expect(error.kod).toBe(424);expect(error.szczegoly.przebieg).toBeTruthy();
 expect(error.message).toContain('Nie ponowiono');expect(error.message).not.toContain('nie naliczono');
 expect(fake.calls.filter(c=>c.method==='POST')).toHaveLength(1);
});
it('a step may name its own model; the answer records it while the default stays the application model',async()=>{
 fake.queries(()=>({text:'{"ok":true}',data:{ok:true}}));
 const out=await pytanie({instructions:'Autor',prompt:'Materiały',model:'claude-opus-5-5',effort:'xhigh',czekajSek:900,retryModelTimeout:false,label:'Autor'});
 const post=fake.calls.find(c=>c.method==='POST'&&c.path==='/v1/queries')!;
 expect(post.body).toMatchObject({model:'claude-opus-5-5',effort:'xhigh',timeout_sec:900});
 expect(out).toMatchObject({model:'claude-opus-5-5',effort:'xhigh'});
 fake.calls.length=0;await pytanie({prompt:'x',label:'krok'});
 expect(fake.calls.find(c=>c.method==='POST'&&c.path==='/v1/queries')!.body.model).toBe('gpt-6.1-sol');
});
