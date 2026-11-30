import {afterAll,afterEach,beforeAll,beforeEach,expect,it,vi} from 'vitest';
import {fakeSrodowisko,type FakeSrodowisko} from './test-fixtures/srodowisko';
import {PREFLIGHT_RETRY_MS,PRODUCT_IMAGE_MODEL,generateProviderImage,imageProviderCapabilities,modeleSrodowiska} from './image-provider';
import {SrodowiskoBlad} from './srodowisko';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1kAAAAASUVORK5CYII=','base64');
let fake:FakeSrodowisko;
const realSetTimeout=globalThis.setTimeout,realTick=()=>new Promise(r=>realSetTimeout(r,5));
beforeAll(async()=>{fake=await fakeSrodowisko();});
afterAll(async()=>{await fake.close();});
beforeEach(()=>{vi.stubEnv('SRODOWISKO_URL',fake.url);vi.stubEnv('SRODOWISKO_API_KEY',fake.apiKey);fake.calls.length=0;fake.images(null);
 fake.capabilities({workers:[],models:{ids:['gpt-image-2.5-flare']}});});
afterEach(()=>{vi.useRealTimers();vi.unstubAllEnvs();});
it('generates through the environment image request with references as data URLs and the aspect-ratio size',async()=>{
 fake.images(()=>({b64:png.toString('base64')}));
 expect(imageProviderCapabilities().image).toBe(true);
 const result=await generateProviderImage('Preserve construction','4:5',[{bytes:png,mimeType:'image/png'}]);
 expect(result.bytes).toEqual(png);expect(result.model).toBe('gpt-image-2.5-flare');
 const post=fake.calls.find(c=>c.method==='POST'&&c.path==='/v1/images')!;
 expect(post.body).toMatchObject({model:'gpt-image-2.5-flare',prompt:'Preserve construction',quality:'high',size:'1024x1280',images:[{url:'data:image/png;base64,'+png.toString('base64')}]});
 expect(post.headers['idempotency-key']).toMatch(/^obraz-[0-9a-f-]{36}-1$/);
});
it('does not start when the environment does not offer the exact model',async()=>{
 fake.capabilities({workers:[],models:{ids:['gpt-image-2.5-sunburst']}});
 await expect(generateProviderImage('Logo','1:1',[])).rejects.toThrow('nie udostępnia');
 expect(fake.calls.some(c=>c.path==='/v1/images')).toBe(false);
});
// Obrazy z naszym produktem rysuje Sunburst (wierność wyglądu z AliExpress), logo dalej Flare.
it('draws product images with Sunburst only when the environment offers it, and does not start otherwise',async()=>{
 fake.capabilities({workers:[],models:{ids:['gpt-image-2.5-flare','gpt-image-2.5-sunburst']}});fake.images(()=>({b64:png.toString('base64')}));
 const result=await generateProviderImage('Same unit in every panel','1:1',[{bytes:png,mimeType:'image/png'}],PRODUCT_IMAGE_MODEL);
 expect(result.model).toBe('gpt-image-2.5-sunburst');
 expect(fake.calls.find(c=>c.method==='POST'&&c.path==='/v1/images')!.body).toMatchObject({model:'gpt-image-2.5-sunburst',prompt:'Same unit in every panel'});
 fake.calls.length=0;fake.capabilities({workers:[],models:{ids:['gpt-image-2.5-flare']}});
 await expect(generateProviderImage('Same unit','1:1',[],PRODUCT_IMAGE_MODEL)).rejects.toThrow('nie udostępnia gpt-image-2.5-sunburst');
 expect(fake.calls.some(c=>c.path==='/v1/images')).toBe(false);
});
it('retries an overloaded generator under a new key and reports a rejected prompt as a known failure',async()=>{
 vi.useFakeTimers({shouldAdvanceTime:true});
 fake.images((_b,key)=>key.endsWith('-1')?{state:'failed',error:{code:'model_error',status:503,message:'overloaded',retryable:true}}:{b64:png.toString('base64')});
 // 15 s przerwy przed ponowieniem przewija zegar testu (dawniej czekała naprawdę i pod obciążeniem pełnego zestawu przekraczała limit 20 s).
 const pending=generateProviderImage('Logo','1:1',[]);
 while(fake.calls.filter(c=>c.method==='POST').length<2){await realTick();await vi.advanceTimersByTimeAsync(1000);}
 expect((await pending).bytes).toEqual(png);
 expect(fake.calls.filter(c=>c.method==='POST').map(c=>c.headers['idempotency-key'].slice(-2))).toEqual(['-1','-2']);
 fake.images(()=>({state:'failed',error:{code:'model_rejected',status:400,message:'unsafe prompt',retryable:false}}));
 const error=await generateProviderImage('Logo','1:1',[]).catch(e=>e);
 expect(error.known).toBe(true);expect(error.message).toContain('unsafe prompt');
});
// Wdrożenie API środowiska (Recreate) to kilka sekund 503 — kontrola modeli przeczekuje je, zamiast zgłosić
// „Nie rozpoczęto generowania” (inaczej sesja kopii stoi na niepewnej operacji).
it('waits out a brief environment outage at the model check instead of failing the generation',async()=>{
 vi.useFakeTimers({shouldAdvanceTime:true});
 fake.images(()=>({b64:png.toString('base64')}));
 const outage={method:'GET',path:/^\/v1\/capabilities$/,status:503,code:'runtime_unavailable',message:'restart'};
 fake.failures.push({...outage},{...outage});
 const pending=generateProviderImage('Logo','1:1',[]);
 while(!fake.calls.some(c=>c.method==='POST'&&c.path==='/v1/images')){await realTick();await vi.advanceTimersByTimeAsync(1000);}
 expect((await pending).model).toBe('gpt-image-2.5-flare');
 expect(fake.calls.filter(c=>c.path==='/v1/capabilities')).toHaveLength(3);
});
it('signals sending only after the model check passed, right before the request leaves',async()=>{
 const sent:string[]=[];fake.images(()=>({b64:png.toString('base64')}));
 fake.capabilities({workers:[],models:{ids:['gpt-image-2.5-sunburst']}});
 await expect(generateProviderImage('Logo','1:1',[],undefined,{sending:()=>sent.push('x')})).rejects.toThrow('nie udostępnia');
 expect(sent).toEqual([]);
 fake.capabilities({workers:[],models:{ids:['gpt-image-2.5-flare']}});
 await generateProviderImage('Logo','1:1',[],undefined,{sending:()=>sent.push(String(fake.calls.filter(c=>c.path==='/v1/images').length))});
 expect(sent).toEqual(['0']);
});
it('model check retries only transient environment errors, at most three times',async()=>{
 const sleeps:number[]=[];const sleep=async(ms:number)=>{sleeps.push(ms);};
 let n=0;const flaky=async()=>{if(++n<3)throw new SrodowiskoBlad('HTTP 503',503,'runtime_unavailable');return {models:{ids:['x']}};};
 expect(await modeleSrodowiska({read:flaky as any,sleep})).toEqual(['x']);expect(sleeps).toEqual([3000,7000]);
 sleeps.length=0;
 await expect(modeleSrodowiska({read:(async()=>{throw new SrodowiskoBlad('HTTP 503',503,'runtime_unavailable');}) as any,sleep})).rejects.toThrow('503');
 expect(sleeps).toEqual(PREFLIGHT_RETRY_MS);
 sleeps.length=0;
 await expect(modeleSrodowiska({read:(async()=>{throw new SrodowiskoBlad('HTTP 401',401,'unauthorized');}) as any,sleep})).rejects.toThrow('401');
 expect(sleeps).toEqual([]);
});
it('rejects bytes that are not a PNG image as a known failure',async()=>{
 fake.images(()=>({b64:Buffer.from('<html>error</html>').toString('base64')}));
 const error=await generateProviderImage('Logo','1:1',[]).catch(e=>e);
 expect(error.known).toBe(true);expect(error.message).toContain('zamiast obrazu PNG');
});
// „Generator odrzucił żądanie” (HTTP 400) — odmowa treści przy poprawkach kreacji z nagim ciałem pod
// prysznicem. Jasny komunikat, jedno zlecenie, bez ponawiania.
it('reports a content-policy rejection with a human message and does not retry it',async()=>{
 fake.images(()=>({state:'failed',error:{code:'model_rejected',status:400,message:'Your request was rejected as a result of our safety system. safety_violations=[sexual].',retryable:false}}));
 const error=await generateProviderImage('Popraw kreację','4:5',[{bytes:png,mimeType:'image/png'}]).catch(e=>e);
 expect(error.known).toBe(true);expect(error.message).toContain('zasady treści');expect(error.message).toContain('safety system');
 expect(fake.calls.filter(c=>c.method==='POST'&&c.path==='/v1/images')).toHaveLength(1);
});
it('sends each reference with the type of its bytes and converts other formats to PNG',async()=>{
 fake.images(()=>({b64:png.toString('base64')}));
 const gif=Buffer.from('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==','base64');
 await generateProviderImage('Preserve construction','1:1',[{bytes:png,mimeType:'image/webp'},{bytes:gif,mimeType:'image/gif'}]);
 const [mislabeled,converted]=fake.calls.find(c=>c.method==='POST'&&c.path==='/v1/images')!.body.images.map((i:any)=>i.url as string);
 expect(mislabeled).toBe('data:image/png;base64,'+png.toString('base64'));
 expect(converted.startsWith('data:image/png;base64,')).toBe(true);expect(Buffer.from(converted.split(',')[1],'base64').subarray(1,4).toString()).toBe('PNG');
});
it('rejects an over-long prompt before calling the generator',async()=>{
 const error=await generateProviderImage('x'.repeat(32_001),'1:1',[]).catch(e=>e);
 expect(error.known).toBe(true);expect(error.message).toContain('limit to 32000');expect(fake.calls.some(c=>c.path==='/v1/images')).toBe(false);
});
