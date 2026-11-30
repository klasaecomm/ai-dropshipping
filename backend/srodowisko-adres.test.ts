import {afterEach,describe,expect,it,vi} from 'vitest';
import {adresSrodowiska,kontraktFloty,srodowiskoPodpiete} from './srodowisko';
// Adres środowiska pochodzi wyłącznie z konfiguracji; bez niego środowisko nie jest podpięte.
describe('adres środowiska',()=>{
 afterEach(()=>vi.unstubAllEnvs());
 it('bez adresu — pusty adres i brak podpięcia, także z kluczem',()=>{
  expect(adresSrodowiska({} as any)).toBe('');
  expect(adresSrodowiska({SRODOWISKO_URL:'  '} as any)).toBe('');
  vi.stubEnv('SRODOWISKO_URL','');vi.stubEnv('FLOTA_SRODOWISKO_URL','');vi.stubEnv('SRODOWISKO_API_KEY','k');
  expect(srodowiskoPodpiete()).toBe(false);
 });
 it('lokalne środowisko /v1 — adres bez końcowego /v1, kontrakt /v1',()=>{
  expect(adresSrodowiska({SRODOWISKO_URL:'http://localhost:8090'} as any)).toBe('http://localhost:8090');
  expect(adresSrodowiska({SRODOWISKO_URL:'http://127.0.0.1:5555/v1'} as any)).toBe('http://127.0.0.1:5555');
  vi.stubEnv('SRODOWISKO_URL','http://localhost:8090/v1/');vi.stubEnv('FLOTA_SRODOWISKO_URL','');vi.stubEnv('SRODOWISKO_API_KEY','k');
  expect(srodowiskoPodpiete()).toBe(true);
  expect(kontraktFloty()).toBe(false);
 });
 it('jawny adres trybu zleceń zostaje',()=>{
  expect(adresSrodowiska({FLOTA_SRODOWISKO_URL:'https://runtime.example/service/v1/runtime/'} as any)).toBe('https://runtime.example/service/v1/runtime');
 });
});
