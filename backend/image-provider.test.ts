import {describe,it,expect,vi,afterEach} from 'vitest';
import {generateProviderImage,imageProviderCapabilities} from './image-provider';
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
// Obrazy idą wyłącznie przez środowisko wykonawcze (POST /v1/images, image-provider-srodowisko.test.ts). Bez niego nie ma
// zapasowej drogi: ani bezpośredniego CLIProxy, ani Gemini, ani lokalnego adresu.
describe('GPT Image Flare 2.5 bez zapasowej drogi',()=>{
 it('without the execution environment there is a clear block and no request at all, even with old CLIProxy or Gemini keys',async()=>{
  vi.stubEnv('SRODOWISKO_URL','');vi.stubEnv('SRODOWISKO_API_KEY','');
  vi.stubEnv('CLIPROXY_BASE_URL','http://proxy.test/v1');vi.stubEnv('CLIPROXY_API_KEY','test-key');vi.stubEnv('GEMINI_API_KEY','exists');vi.stubGlobal('fetch',vi.fn());
  expect(imageProviderCapabilities()).toMatchObject({image:false,imageProvider:'srodowisko',imageReason:expect.stringContaining('środowiska wykonawczego')});
  const error=await generateProviderImage('Logo','1:1',[]).catch(e=>e);
  expect(error.known).toBe(true);expect(error.message).toContain('wymaga środowiska wykonawczego');expect(fetch).not.toHaveBeenCalled();
 });
 it('refuses a different configured image model before asking the environment',async()=>{
  vi.stubEnv('SRODOWISKO_URL','http://srodowisko.test');vi.stubEnv('SRODOWISKO_API_KEY','key');vi.stubEnv('IMAGE_MODEL','gpt-image-2.5-sunburst');vi.stubGlobal('fetch',vi.fn());
  await expect(generateProviderImage('Logo','1:1',[])).rejects.toThrow('Wymagany model obrazów to gpt-image-2.5-flare');expect(fetch).not.toHaveBeenCalled();
 });
});
