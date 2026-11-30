import {describe,expect,it} from 'vitest';
import {classifyFailure,environmentFailure,failureDetail,failureLine} from './failure-reason';

// Typowe teksty błędów: powód ma mówić, gdzie zajrzeć, a nie „coś poszło nie tak”.
describe('classifyFailure',()=>{
 it('limit bramki modeli podaje usługę i HTTP',()=>{
  const f=classifyFailure('CLIProxy HTTP 429. Generator odrzucił żądanie.');
  expect(f).toMatchObject({kind:'renewable',category:'ai_limit',title:'Limity AI wyczerpane',detail:'bramka modeli, HTTP 429'});
  expect(failureLine(f)).toBe('Limity AI wyczerpane (bramka modeli, HTTP 429)');
 });
 it('kod środowiska ma pierwszeństwo, konto i model z komunikatu',()=>{
  const f=environmentFailure({error_code:'rate_limit',error:'API Error: 429 usage limit reached for account ops-2@example.com (gpt-6.1-sol)'});
  expect(f.category).toBe('ai_limit');
  expect(f.detail).toBe('HTTP 429, konto ops-2@example.com, gpt-6.1-sol');
  expect(environmentFailure({error_code:'model_pool_unavailable',error:'All credentials for model gpt-6.1-sol are cooling down'}).title).toBe('Bramka modeli bez wolnego konta');
  expect(environmentFailure({error_code:'auth',error:'unexpected status 401 Unauthorized'})).toMatchObject({kind:'renewable',category:'ai_auth',detail:'HTTP 401'});
  expect(environmentFailure({error_code:'context_overflow',error:'prompt is too long'}).kind).toBe('data');
 });
 it('proces zabity z zewnątrz to utrata maszyny',()=>{
  expect(classifyFailure('agent exited signal:SIGKILL','agent_crashed').category).toBe('machine');
  expect(classifyFailure('exit code 1','agent_crashed')).toMatchObject({category:'agent',detail:'exit code 1'});
 });
 it('limit usługi spoza AI nie udaje limitu AI',()=>{
  expect(classifyFailure('GetHookd HTTP 429; brak automatycznego ponowienia.').title).toBe('Limit zapytań: GetHookd');
  expect(classifyFailure('Meta API rate limit reached for account act_1000000000000001. Retry after 1800 seconds.'))
   .toMatchObject({category:'meta',detail:'konto act_1000000000000001, odnowienie za ok. 30 min'});
  expect(classifyFailure('AliExpress HTTP 502: AliExpress API rejected request: ApiCallLimit - Api access frequency exceeds the limit.').category).toBe('aliexpress');
 });
 it('przeciążenie i przerwanie aktualizacją są odnawialne',()=>{
  expect(classifyFailure('Ocena wizualna środowiska wykonawczego HTTP 502: Our servers are currently overloaded. Please try again later.'))
   .toMatchObject({category:'ai_overload',detail:'środowisko wykonawcze, HTTP 502'});
  expect(classifyFailure('Zapisano bieżącą operację; kontynuacja po aktualizacji aplikacji.')).toMatchObject({kind:'renewable',category:'restart'});
  expect(classifyFailure('Środowisko wykonawcze HTTP 503: unavailable').category).toBe('environment');
 });
 it('logowanie, kredyty i konfiguracja czekają na człowieka',()=>{
  expect(classifyFailure('Higgsfield: out of credits').kind).toBe('human');
  expect(classifyFailure('Instagram w Chrome maszyny worker-1 wymaga zalogowania')).toMatchObject({kind:'human',category:'login',detail:'maszyna worker-1'});
 });
 it('nieznany błąd nie zapętla się i pokazuje pierwsze zdanie',()=>{
  expect(classifyFailure('Agent nie zapisał poprawnego facebook-page.json. Reszta.')).toMatchObject({kind:'data',category:'unknown',detail:'Agent nie zapisał poprawnego facebook-page.json'});
  expect(classifyFailure('').detail).toBe('');
 });
 it('detail bez konkretów jest pusty',()=>{
  expect(failureDetail('przeciążone')).toBe('');
  expect(failureDetail('Claude AI usage limit reached|1793790000')).toMatch(/^Claude, odnowienie \d\d:\d\d$/);
 });
});
describe('przerwa Meta',()=>{
 it('„Meta chwilowo ogranicza zapytania” z bramki startu i exchange’u to odnawialny limit Meta, nie „Nie udało się dokończyć”',()=>{
  for(const t of ['Meta chwilowo ogranicza zapytania z konta reklamowego (za dużo naraz) — system spróbuje ponownie po 13:42.',
   'META_RATE_LIMITED: Meta chwilowo ogranicza zapytania z tego konta reklamowego (za dużo naraz). Strona nie była sprawdzana; sprawdzenie wróci po przerwie.'])
   expect(classifyFailure(t)).toMatchObject({kind:'renewable',category:'service_limit',title:'Limit zapytań: Meta'});
 });
});

describe('usługa w tytule',()=>{
 it('nie powtarza się w konkrecie',()=>{
  expect(failureLine(classifyFailure('BFF 502'))).toBe('BFF: usługa chwilowo niedostępna');
  expect(failureLine(classifyFailure('GetHookd HTTP 429; brak automatycznego ponowienia.'))).toBe('Limit zapytań: GetHookd (HTTP 429)');
 });
});
