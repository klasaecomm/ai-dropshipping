import {afterAll,afterEach,beforeAll,beforeEach,expect,it,vi} from 'vitest';
import {fakeSrodowisko,type FakeSrodowisko} from './test-fixtures/srodowisko';
import {builderGatewayStatus} from './store-builder';
let fake:FakeSrodowisko;
beforeAll(async()=>{fake=await fakeSrodowisko();});
afterAll(async()=>{await fake.close();});
beforeEach(()=>{vi.stubEnv('SRODOWISKO_URL',fake.url);vi.stubEnv('SRODOWISKO_API_KEY',fake.apiKey);});
afterEach(()=>vi.unstubAllEnvs());
it('reads builder readiness from the execution environment, not the old gateway',async()=>{
 expect(await builderGatewayStatus()).toEqual({ready:true,reason:null,model_available:true});
 expect(fake.calls.at(-1)).toMatchObject({method:'GET',path:'/v1/capabilities'});
});
it('is not ready while the review machine is offline or the environment is unreachable',async()=>{
 fake.capabilities({workers:[{id:'worker-1',agent:'claude',online:true},{id:'worker-2',agent:'codex',online:false}],models:{ids:['claude-opus-5-5']}});
 expect(await builderGatewayStatus()).toEqual({ready:false,reason:'review_worker_unavailable',model_available:true});
 vi.stubEnv('SRODOWISKO_URL','http://127.0.0.1:9');
 expect(await builderGatewayStatus()).toEqual({ready:false,reason:'gateway_unavailable'});
});
it('without the execution environment the builder is not ready and asks nothing else (no old gateway fallback)',async()=>{
 vi.stubEnv('SRODOWISKO_URL','');const before=fake.calls.length;const f=vi.fn();vi.stubGlobal('fetch',f);
 try{expect(await builderGatewayStatus()).toEqual({ready:false,reason:'srodowisko_not_configured'});}finally{vi.unstubAllGlobals();}
 expect(f).not.toHaveBeenCalled();expect(fake.calls.length).toBe(before);
});
