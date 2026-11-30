import {describe,expect,it,vi} from 'vitest';
import {REVIEW_LIMIT_ERROR,canRepeatReview,environmentGate,environmentHoldText,environmentRetry,environmentRetryMinutes,environmentWaitText,failedReviewNext,isEnvironmentWait,machineVersions,repeatReviewNote,repeatReviewStep,reviewEvidenceDir,shortProblem} from './store-review-repeat';

// Odbiór zablokowany przez środowisko (np. padnięta przeglądarka) nie może zlecać płatnej poprawki ani liczyć się do limitu;
// sklep dostaje jawny status oczekiwania.
const hash='a1b2c3d4'.repeat(8);
describe('droga po niezaliczonym odbiorze',()=>{
 it('blokada środowiska: ponowny odbiór — także na limicie, bez poprawki i bez liczenia do limitu',()=>{
  expect(failedReviewNext({revision:12,sale_revision:9},{environment_blocked:true})).toBe('environment');
  expect(failedReviewNext({revision:10,sale_revision:9},{environment_blocked:true})).toBe('environment');
  // Bez limitu odbiorów: kolejny niezaliczony odbiór to zawsze poprawka.
  expect(failedReviewNext({revision:12,sale_revision:9},{environment_blocked:false})).toBe('repair');
  expect(failedReviewNext({revision:40,sale_revision:0},{})).toBe('repair');
  expect(failedReviewNext({revision:11,sale_revision:9},{})).toBe('repair');
  expect(failedReviewNext({revision:2,sale_revision:null},{})).toBe('repair');
 });
 it('odstęp prób 5, 15, 30, potem co 60 minut; ponowne przetworzenie tego samego przebiegu nie liczy próby drugi raz',()=>{
  expect([1,2,3,4,10,0].map(environmentRetryMinutes)).toEqual([5,15,30,60,60,5]);
  const now=new Date('2026-11-02T15:20:00Z');
  const first=environmentRetry({candidate_hash:hash,passed:false},hash,'run-1',now,{'worker-2':'v1'});
  expect(first).toEqual({attempt:1,minutes:5,run:'run-1',retry_after:'2026-11-02T15:25:00.000Z',versions:{'worker-2':'v1'}});
  const second=environmentRetry({candidate_hash:hash,environment_blocked:true,environment_retry:first},hash,'run-2',now);
  expect(second).toMatchObject({attempt:2,minutes:15,versions:null});
  expect(environmentRetry({candidate_hash:hash,environment_blocked:true,environment_retry:{...second,attempt:5}},hash,'run-6',now)).toMatchObject({attempt:6,minutes:60});
  // Ten sam przebieg (np. chwilowy błąd bazy po zapisaniu raportu) — ta sama próba.
  expect(environmentRetry({candidate_hash:hash,environment_blocked:true,environment_retry:second},hash,'run-2',now)).toMatchObject({attempt:2,minutes:15});
  // Inna wersja sklepu albo raport bez blokady zaczyna od nowa.
  expect(environmentRetry({candidate_hash:'0'.repeat(64),environment_blocked:true,environment_retry:second},hash,'run-3',now).attempt).toBe(1);
  expect(environmentRetry(null,hash,null,now).attempt).toBe(1);
 });
 it('stan w panelu z godziną warszawską; dowody powtórki we własnym katalogu; polecenie świeżej sesji',()=>{
  const text=environmentWaitText(new Date('2026-11-02T15:40:00Z'));
  expect(text).toBe('Odbiór czeka na sprawną przeglądarkę środowiska · ponowienie o 16:40');
  expect(environmentWaitText(new Date('2026-11-02T15:40:00Z'),'Computer Use: Transport closed; Browser Use timeout.')).toBe('Odbiór czeka na sprawną przeglądarkę środowiska · ponowienie o 16:40 · przyczyna: Computer Use: Transport closed');
  expect(isEnvironmentWait(environmentHoldText('przeglądarka środowiska niegotowa (worker-2)','x'))).toBe(true);
  expect(shortProblem('a'.repeat(200))).toHaveLength(90);expect(shortProblem(null)).toBe('');
  expect(isEnvironmentWait(text)).toBe(true);expect(isEnvironmentWait('Cena czeka na Twoje zatwierdzenie')).toBe(false);expect(isEnvironmentWait(null)).toBe(false);
  expect(reviewEvidenceDir(12,`store:b:review:12`)).toBe('12');
  expect(reviewEvidenceDir(12,`store:b:review:12:ponowny-odbior:3`)).toBe('12-ponowny-3');
  expect(reviewEvidenceDir(12,`store:b:review:12:ponowny-odbior:3:raport:run-9`)).toBe('12-ponowny-3');
  const note=repeatReviewNote(hash,'Poprzedni odbiór przerwała blokada środowiska odbioru (Chrome).');
  expect(note).toContain(`candidate_hash ${hash}`);expect(note).toContain('nowa sesja odbiorcy');expect(note).toContain('environment_blocked');
 });
});
describe('„Wznów odbiór” samym nowym odbiorem (canRepeatReview)',()=>{
 // Stan sklepu: blocked po limicie, przetworzony odbiór rewizji 12, raport sprzed environment_blocked.
 const jasniak={status:'blocked',error:REVIEW_LIMIT_ERROR,candidate_hash:hash,step_kind:'review',execution_state:'processed',review_environment:false,deleted_at:null};
 it('limit odbiorów (raport sprzed zmiany) albo raport z blokadą środowiska; tylko po przetworzonym odbiorze',()=>{
  expect(canRepeatReview(jasniak)).toBe(true);
  expect(canRepeatReview({...jasniak,error:'Przerwano na prośbę operatorki',review_environment:true})).toBe(true);
  expect(canRepeatReview({...jasniak,error:'Agent zakończył zadanie: failed'})).toBe(false);
  expect(canRepeatReview({...jasniak,execution_state:'succeeded'})).toBe(false);
  expect(canRepeatReview({...jasniak,step_kind:'repair'})).toBe(false);
  expect(canRepeatReview({...jasniak,status:'reviewing'})).toBe(false);
  expect(canRepeatReview({...jasniak,deleted_at:'2026-11-02'})).toBe(false);
  expect(canRepeatReview({...jasniak,candidate_hash:null})).toBe(false);
 });
 it('po raporcie z blokadą: także powtórka przerwana przed wysłaniem albo zakończona porażką agenta; trwającej nie zastępuje',()=>{
  const env={...jasniak,error:'Przerwano na prośbę operatorki',review_environment:true};
  expect(canRepeatReview({...env,execution_state:'queued',step_sent:false})).toBe(true);
  expect(canRepeatReview({...env,error:'Agent zakończył zadanie: failed (agent_crashed)',execution_state:'failed',step_sent:true})).toBe(true);
  expect(canRepeatReview({...env,execution_state:'cancelled',step_sent:true})).toBe(true);
  expect(canRepeatReview({...env,execution_state:'queued',step_sent:true})).toBe(false);
  expect(canRepeatReview({...env,execution_state:'running',step_sent:true})).toBe(false);
  // Bez raportu z blokadą środowiska porażka agenta zostaje przy dotychczasowych drogach (wznowienie środowiska, „Edytuj”).
  expect(canRepeatReview({...jasniak,execution_state:'failed',step_sent:true})).toBe(false);
 });
 it('krok odbioru tej rewizji wraca do kolejki jako nowa sesja pod nowym kluczem (ten sam wiersz, UNIQUE(build_id,kind,revision))',async()=>{
  const query=vi.fn(async(_sql:string,args:unknown[]=[])=>({rowCount:1,rows:[{request_key:`${args[1]}4`}]}));
  const body={agent:'codex',prompt:'odbiór'};
  expect(await repeatReviewStep({query},'step-1',{id:'b1',revision:12},body,'2026-11-02T15:40:00.000Z')).toBe('store:b1:review:12:ponowny-odbior:4');
  const [sql,args]=query.mock.calls[0];
  expect(sql).toContain("request_key=$2||(resume_epoch+1)::text,resume_epoch=resume_epoch+1");
  expect(sql).toMatch(/previous_session=NULL,gateway_session=NULL,\s*srodowisko_run=NULL,srodowisko=true,state='queued',result=NULL,resume_count=0,resource_resume_count=0,retry_after=\$4/);
  expect(sql).toContain("WHERE id=$1 AND kind='review'");
  expect(args).toEqual(['step-1','store:b1:review:12:ponowny-odbior:',body,'2026-11-02T15:40:00.000Z']);
  query.mockResolvedValueOnce({rowCount:0,rows:[]});
  await expect(repeatReviewStep({query},'step-1',{id:'b1',revision:12},body,null)).rejects.toThrow('Brak kroku odbioru');
 });
});

describe('ponowienie według stanu środowiska (environmentGate)',()=>{
 // Zamiast ślepych 20/40/60 min odbiór rusza przy gotowej maszynie odbioru.
 const win=(extra:Record<string,unknown>={})=>({id:'worker-2',agent:'codex',online:true,version:'v2',browser_ready:true,browser_free:6,claim_block:null,...extra});
 const caps=(...workers:any[])=>({workers:[{id:'worker-1',agent:'claude',online:true,browser_ready:true,browser_free:3},...workers]});
 const now=Date.parse('2026-11-04T10:00:00Z');
 const future={retry_after:'2026-11-04T10:30:00Z',versions:{'worker-2':'v1'}},past={retry_after:'2026-11-04T09:55:00Z',versions:{'worker-2':'v2'}};
 it('po terminie rusza przy gotowej maszynie; bez niej czeka z konkretnym powodem — także po terminie',()=>{
  expect(environmentGate(past,caps(win()),now)).toEqual({start:true,reason:null,updated:false});
  expect(environmentGate(past,caps(win({browser_ready:false})),now)).toEqual({start:false,reason:'przeglądarka środowiska niegotowa (worker-2)',updated:false});
  expect(environmentGate(past,caps(win({online:false})),now).reason).toBe('maszyna worker-2 offline');
  expect(environmentGate(past,caps(win({browser_free:0})),now).reason).toBe('brak wolnej przeglądarki (worker-2)');
  expect(environmentGate(past,caps(win({claim_block:'maintenance'})),now).reason).toBe('maszyna worker-2 wstrzymana (maintenance)');
 });
 it('wdrożona poprawka środowiska (nowa wersja gotowej maszyny) — od razu, bez czekania na termin',()=>{
  expect(environmentGate(future,caps(win()),now)).toEqual({start:true,reason:null,updated:true});
  expect(environmentGate({...future,versions:{'worker-2':'v2'}},caps(win()),now)).toEqual({start:false,reason:null,updated:false});
  expect(environmentGate({...future,versions:null},caps(win()),now).start).toBe(false);
  expect(environmentGate(future,caps(win({browser_ready:false})),now).start).toBe(false);
 });
 it('błąd odczytu albo odpowiedź bez maszyn codex nie zatrzymuje ponowień na zawsze — decyduje termin',()=>{
  expect(environmentGate(past,null,now)).toEqual({start:true,reason:null,updated:false});
  expect(environmentGate(future,null,now).start).toBe(false);
  expect(environmentGate(past,{workers:[]},now).start).toBe(true);
  expect(environmentGate(null,caps(win()),now).start).toBe(true);
 });
 // Mac środowiska ma agents [claude, codex] (agent = claude), a Windows i Linux są odłączone — odbiór idzie na Macu.
 it('Mac floty z Codexem na liście agentów jest maszyną odbioru; powód czekania z maszyny w sieci, nie z wyłączonej',()=>{
  const mac=(extra:Record<string,unknown>={})=>({id:'worker-3',agent:'claude',agents:['claude','codex'],online:true,version:'v3',browser_ready:true,browser_free:28,claim_block:null,...extra});
  const off=win({online:false});
  expect(environmentGate(past,caps(off,mac()),now)).toEqual({start:true,reason:null,updated:false});
  expect(environmentGate(past,caps(off,mac({browser_free:0})),now).reason).toBe('brak wolnej przeglądarki (worker-3)');
  expect(environmentGate(past,caps(mac({online:false})),now).reason).toBe('maszyna worker-3 offline');
  expect(machineVersions(caps(mac()))).toEqual({'worker-3':'v3'});
  // Maszyna z samym Claude'em (agents bez codex) nie odbiera.
  expect(environmentGate(past,{workers:[{...mac(),agents:['claude']}]},now)).toEqual({start:true,reason:null,updated:false});
  expect(machineVersions({workers:[{...mac(),agents:['claude']}]})).toBeNull();
 });
 it('wersje maszyn odbioru zapisane przy blokadzie',()=>{
  expect(machineVersions(caps(win(),{id:'worker-4',agent:'codex',version:null}))).toEqual({'worker-2':'v2','worker-4':null});
  expect(machineVersions(null)).toBeNull();expect(machineVersions({workers:[{id:'worker-1',agent:'claude'}]})).toBeNull();
 });
});
// Odbiór paska stoi w „blocked” na „wyczerpało automatyczne wznowienia po limicie modelu”.
describe('wyczerpane wznowienia środowiska',()=>{
 it('kontynuacja tej samej sesji po 30, 60, 120, 180, potem co 240 min; czytelne czekanie systemowe, nie decyzja operatora',async()=>{
  const {ENVIRONMENT_RESUME_LIMIT,environmentResumeMinutes,environmentResumeWaitText,isSystemWait}=await import('./store-review-repeat');
  expect([1,2,3,4,5,6,8].map(environmentResumeMinutes)).toEqual([30,60,120,180,240,240,240]);
  expect(ENVIRONMENT_RESUME_LIMIT).toBeGreaterThanOrEqual(6);
  const text=environmentResumeWaitText('limicie modelu',new Date('2026-11-04T09:40:00Z'));
  expect(text).toBe('Czeka na wznowienie w środowisku wykonawczym po limicie modelu · ponowienie o 10:40');
  expect(isSystemWait(text)).toBe(true);expect(isSystemWait(environmentWaitText(new Date('2026-11-04T09:40:00Z')))).toBe(true);
  expect(isSystemWait('Cena czeka na Twoje zatwierdzenie: …')).toBe(false);expect(isSystemWait(null)).toBe(false);
  const {storeSystemWait,storeOperatorWait,storeProgress}=await import('./store-progress');
  expect(storeSystemWait({status:'reviewing',error:text})).toBe(text);
  expect(storeOperatorWait({status:'reviewing',error:text})).toBeNull();
  expect(storeProgress({status:'reviewing',error:text})).toBe(text);
  expect(storeSystemWait({status:'blocked',error:text})).toBeNull();
 });
});
// Odnawialne awarie środowiska wznawiamy sami, a po limicie „Wznów” ma działać i mówić, co się stało.
describe('kontynuacje kroku sklepu',()=>{
 it('8 po wyczerpanym auto_resume, 3 po awarii maszyny lub bramki, 0 po błędzie danych',async()=>{
  const {continuationLimit,continuationMinutes,stepContinuable,ENVIRONMENT_RESUME_LIMIT,STORE_CONTINUE_LIMIT}=await import('./store-review-repeat');
  const run=(stan:string,error_code:string,error='')=>({stan,blad:{error_code,error}});
  expect(continuationLimit(run('failed','rate_limit'))).toBe(ENVIRONMENT_RESUME_LIMIT);
  expect(continuationLimit(run('failed','model_pool_unavailable'))).toBe(ENVIRONMENT_RESUME_LIMIT);
  expect(continuationLimit(run('failed','agent_crashed','exit 1'))).toBe(STORE_CONTINUE_LIMIT);
  expect(continuationLimit(run('failed','agent_crashed','kod wyjścia signal:SIGKILL'))).toBe(ENVIRONMENT_RESUME_LIMIT);
  expect(continuationLimit(run('failed','auth'))).toBe(STORE_CONTINUE_LIMIT);
  expect([1,2,3,4].map(n=>continuationMinutes(run('failed','auth'),n))).toEqual([10,30,60,60]);
  expect([1,2].map(n=>continuationMinutes(run('failed','rate_limit'),n))).toEqual([30,60]);
  for(const code of ['context_overflow','model_not_found','invalid_request'])expect(continuationLimit(run('failed',code))).toBe(0);
  expect(continuationLimit(run('succeeded','rate_limit'))).toBe(0);
  expect(stepContinuable(run('failed','context_unavailable'))).toBe(false);
  expect(stepContinuable(run('failed','agent_crashed','No conversation found with session ID: x'))).toBe(false);
 });
 it('„Wznów” tylko przy kroku zatrzymanym przez środowisko, z konkretnym powodem',async()=>{
  const {canResumeBuild,storeStopReason,storeEditView,STOP_MESSAGE}=await import('./store-edits');
  const kropka={status:'blocked',error:'x',execution_state:'failed',step_sent:true,step_error:{error_code:'rate_limit',error:'API Error: 429 usage limit reached for account ops-2@example.com'}};
  expect(canResumeBuild(kropka)).toBe(true);
  expect(storeStopReason(kropka)).toMatchObject({title:'Limity AI wyczerpane',detail:'HTTP 429, konto ops-2@example.com',kind:'renewable'});
  const view=storeEditView(kropka) as any;expect(view).toMatchObject({can_resume_build:true,stop_reason:{category:'ai_limit'}});expect(view).not.toHaveProperty('step_error');
  expect(canResumeBuild({...kropka,error:STOP_MESSAGE})).toBe(false);
  expect(storeStopReason({...kropka,error:STOP_MESSAGE})).toBeNull();
  expect(canResumeBuild({...kropka,step_sent:false})).toBe(false);
  expect(canResumeBuild({...kropka,status:'reviewing'})).toBe(false);
  // Błąd danych: powód tak, przycisk nie (klik nic by nie zmienił).
  const data={...kropka,step_error:{error_code:'context_overflow',error:'prompt is too long'}};
  expect(canResumeBuild(data)).toBe(false);expect(storeStopReason(data)).toMatchObject({kind:'data',title:'Rozmowa agenta przekroczyła limit kontekstu'});
 });
});

// Kontrakty zapisane dla maszyn Windows i Linux (zamrożone przy budowie i w niewysłanych krokach) — dokładne zdania z bazy.
describe('opis maszyny w zapisanych kontraktach',()=>{
 it('dawne zdania o Windowsie i Linux VM dają bieżący opis Maca floty; bez nich zlecenie zostaje tym samym obiektem',async()=>{
  const {STORE_REVIEWER_ROLE,currentMachineText,currentMachineRequest}=await import('./store-instructions');
  const oldRole=STORE_REVIEWER_ROLE.replace('testerem sklepu na Macu (macOS),','testerem sklepu na Windowsie,')
   .replace(' Pulpit macOS tej maszyny to właściwe środowisko odbioru; nie stawiaj zastępczej przeglądarki.',' Nie buduj środowiska przeglądarki na Linuxie.');
  expect(oldRole).toContain('Jesteś niezależnym testerem sklepu na Windowsie, Codex gpt-6.1-sol/high. Używaj dostępnego oryginalnego Browser Use/Computer Use. Nie buduj środowiska przeglądarki na Linuxie.');
  expect(currentMachineText(oldRole)).toBe(STORE_REVIEWER_ROLE);
  expect(currentMachineText('Jesteś wykonawcą sklepu DO SPRZEDAŻY: Claude Opus 5.5 na Linux VM w środowisku wykonawczym, z prawdziwą przeglądarką Chrome. Niezależny odbiór wykona Codex na Windowsie.'))
   .toBe('Jesteś wykonawcą sklepu DO SPRZEDAŻY: Claude Opus 5.5 na Macu (macOS) w środowisku uruchomieniowym agentów, z prawdziwą przeglądarką Chrome. Niezależny odbiór wykona Codex na Macu.');
  const fresh={agent:'codex',instructions:STORE_REVIEWER_ROLE,prompt:'odbiór'};
  expect(currentMachineRequest(fresh)).toBe(fresh);
  expect(currentMachineRequest({...fresh,instructions:oldRole})).toEqual(fresh);
  expect(currentMachineRequest(null)).toBeNull();
 });
});

