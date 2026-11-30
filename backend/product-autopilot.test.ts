// Reguły autopilota bez bazy: które etapy uznaje za gotowe, co startuje i kiedy staje z powodem dla człowieka.
import { expect, it } from 'vitest';
import { COPY_PICK_TEXT, copyChoice, offerGate, planAutopilot, planFinish, storeFacts, type FinishFacts } from './product-autopilot';
import { derivedRequestId } from './research-chain';
import { researchProductBasis } from './research-source';

const run='11111111-1111-4111-8111-111111111111',productId='22222222-2222-4222-8222-222222222222';
const old='2026-10-01T10:00:00Z',startedAt='2026-10-12T10:00:00Z';
const plan=(latest:Record<string,any>,done:Record<string,any>={},product:any={evidence:{}},attempts:Record<string,string>={})=>
 planAutopilot({productId,runId:run,startedAt,attempts,product,latest,done},()=>false);
const ready={ads:{id:'a',status:'completed',result:{ads:[{id:1}]}},store:{id:'s',status:'partial',result:{assets:[]},finished_at:old}};

it('zaczyna od reklam konkurencji z request_id wyprowadzonym z przebiegu — kompleksowo: GetHookd i internet',()=>{
 expect(plan({})).toEqual({kind:'start',stage:'ads',options:{request_id:derivedRequestId(run,'autopilot-ads'),ads_gethookd:true,ads_internet:true}});
});
it('częściowy sklep (np. bez podglądu) nie blokuje AliExpress; link operatorki jest dostawcą',()=>{
 const product={evidence:{manual:true,brand:{query:'Tailbrook Demo'},aliexpress:{product_id:'1005',url:'https://www.aliexpress.com/item/1005.html',link:'https://www.aliexpress.com/item/1005.html?skuId=9'}}};
 expect(plan(ready,{ads:ready.ads},product)).toEqual({kind:'start',stage:'supplier',options:{request_id:derivedRequestId(productId,'supplier-link'),supplier_url:'https://www.aliexpress.com/item/1005.html?skuId=9'}});
});
it('własny produkt: reklamy konkurencji są dodatkiem — agent szuka obok, brak marki albo pusty wynik nie zatrzymuje AliExpress',()=>{
 const photos={store:{id:'s',status:'completed',result:{source_mode:'manual_v1',assets:[{asset_id:'x'}]}}};
 // Bez żadnej wskazówki agent konkurencji i tak rusza (sam szuka marki), a trwający nie wstrzymuje dostawcy.
 expect(plan(photos,photos,{evidence:{manual:true,brand:{id:null,query:null}}})).toEqual({kind:'start',stage:'ads',options:{request_id:derivedRequestId(run,'autopilot-ads'),ads_gethookd:true,ads_internet:true}});
 expect(plan({...photos,ads:{id:'a',status:'running'}},photos,{evidence:{manual:true}})).toEqual({kind:'start',stage:'supplier',options:{request_id:derivedRequestId(run,'autopilot-supplier')}});
 const noCompetitor={ads:{id:'a',status:'failed',error:'Brakuje marki konkurencji',finished_at:'2026-10-12T11:00:00Z',evaluated:true,fresh:true,auto_recovery:{klasa:'human'}},...photos};
 expect(plan(noCompetitor,photos,{evidence:{manual:true,brand:{id:null,query:'Tailbrook Demo'}}})).toMatchObject({kind:'start',stage:'supplier'});
 expect(plan({...photos,ads:{id:'a',status:'partial',result:{ads:[]},finished_at:old}},photos,{evidence:{manual:true,brand:{query:'X'}}})).toMatchObject({kind:'start',stage:'supplier'});
 // Produkt z GetHookd dalej czeka na reklamy marki źródłowej.
 expect(plan({ads:{id:'a',status:'partial',result:{ads:[]},finished_at:old}})).toMatchObject({kind:'pause',stage:'ads'});
});
it('produkt z GetHookd czeka na trwające reklamy konkurencji (marka źródłowa jest pierwszym krokiem)',()=>{
 expect(plan({ads:{id:'a',status:'running'}})).toEqual({kind:'wait',stage:'ads'});
});
it('czeka, gdy etap trwa albo czeka na automatyczne ponowienie',()=>{
 expect(plan({ads:{id:'a',status:'running'}})).toEqual({kind:'wait',stage:'ads'});
 expect(plan({ads:{id:'a',status:'failed',next_auto_retry_at:'2026-10-12T10:05:00Z'}})).toEqual({kind:'wait',stage:'ads'});
 expect(plan({ads:{id:'a',status:'failed',fresh:true,evaluated:false,finished_at:startedAt}})).toEqual({kind:'wait',stage:'ads'});
});
it('stara porażka sprzed ▶: chwilową wznawia raz, zatrzymaną ręcznie też; trwałą zostawia człowiekowi',()=>{
 expect(plan({ads:{id:'a',status:'failed',error:'fetch failed',finished_at:old,reserved_usd:0,budget_usd:12,step:1,max_steps:16}})).toEqual({kind:'resume',stage:'ads',sessionId:'a'});
 expect(plan({ads:{id:'a',status:'cancelled',finished_at:old}})).toEqual({kind:'resume',stage:'ads',sessionId:'a'});
 expect(plan({ads:{id:'a',status:'cancelled',finished_at:old}},{},{evidence:{}},{ads:'a'})).toMatchObject({kind:'pause',reason:expect.stringContaining('zatrzymano ręcznie')});
 expect(plan({ads:{id:'a',status:'failed',error:'Nie mogę. AI odmówiło pracy.',finished_at:old,reserved_usd:0,budget_usd:12,step:1,max_steps:16}})).toMatchObject({kind:'pause',stage:'ads',reason:expect.stringContaining('AI odmawia')});
});
it('dostawca bez gotowego SKU i porażka w trakcie przebiegu zatrzymują z powodem',()=>{
 expect(plan({...ready,supplier:{id:'d',status:'completed',result:{selected_product:{ready:false}},finished_at:old}},{ads:ready.ads})).toMatchObject({kind:'pause',stage:'supplier',reason:expect.stringContaining('Nie potwierdzono oferty AliExpress')});
 expect(plan({ads:{id:'a',status:'failed',error:'fetch failed',finished_at:'2026-10-12T11:00:00Z',evaluated:true,fresh:true,auto_recovery:{klasa:'exhausted',komunikat:'Ponowiłem automatycznie 3 razy.'}}})).toEqual({kind:'pause',stage:'ads',reason:'Ponowiłem automatycznie 3 razy.'});
});
it('do marki gotowe, gdy marka jest wygenerowana (dalej prowadzi planFinish: zatwierdzenie, reklamy, sklep)',()=>{
 const sku={ready:true,product_id:'1'};const supplier={id:'d',status:'completed',result:{selected_product:sku}};
 const research={id:'r',status:'completed',result:{product_basis:researchProductBasis(sku)}};const brand={id:'b',status:'completed',result:{approval:{status:'pending'}}};
 const done={ads:ready.ads,store:ready.store,supplier,research:{...research,used:sku},brand};
 expect(plan({...ready,supplier,research,brand},done)).toEqual({kind:'done'});
 // Research starą metodą (sprzed oferty AliExpress): nowy research kosztuje, więc decyduje człowiek.
 expect(plan({...ready,supplier,research:{...research,result:{}},brand},{...done,research:{...done.research,result:{}}})).toMatchObject({kind:'pause',stage:'research',reason:expect.stringContaining('starej metody')});
 // Operatorka zleciła nowy research i ten padł chwilowo przed ▶: autopilot go wznawia (nie myli z nieaktualnym).
 expect(plan({...ready,supplier,research:{id:'r2',status:'failed',error:'fetch failed',finished_at:old,reserved_usd:0,budget_usd:25,step:1,max_steps:24},brand},{...done,research:{...done.research,result:{}}})).toEqual({kind:'resume',stage:'research',sessionId:'r2'});
});

// ——— Start do finału: marka zatwierdzana sama, sklep, bramki człowieka; kopie czekają na wybór ———
const work=(state:'none'|'working'|'done'|'stuck'|'choose',reason?:string)=>({state,...(reason?{reason}:{})});
const facts=(o:Partial<FinishFacts>={}):FinishFacts=>({runId:run,brand:{id:'b',status:'completed',approval:'approved',missing:null},copies:work('done'),own:null,
 ownBusy:false,store:{state:'ready'},built:false,favorites:{missing:[],none:false},...o});
it('zastrzeżenia albo niedostępność oferty to bramka przy AliExpress — autopilot czeka włączony, research nie rusza',()=>{
 const sku={ready:true,product_id:'1',red_flags:['Dostawa do PL 20–30 dni (operatorka 2026-10-28)']};
 const supplier={id:'d',status:'completed',result:{selected_product:sku}};
 expect(plan({...ready,supplier},{ads:ready.ads,supplier})).toEqual({kind:'gate',stage:'supplier',gate:'offer',text:'zaakceptuj ofertę AliExpress',detail:'Dostawa do PL 20–30 dni'});
 // Po „Akceptuj ofertę” (te same niezgodności na liście przyjętych) — research rusza sam.
 const accepted={...supplier,result:{selected_product:{...sku,red_flags_accepted:{at:'x',flags:['Dostawa do PL 20–30 dni']}}}};
 expect(plan({...ready,supplier:accepted},{ads:ready.ads,supplier:accepted})).toMatchObject({kind:'start',stage:'research'});
 expect(offerGate({ready:true,offer_refresh:{status:'unavailable',at:'x',problem:'Wariant wyprzedany.'}})).toEqual({text:'wybierz inną ofertę AliExpress',detail:'Wariant wyprzedany.'});
 expect(offerGate({ready:true,sku_id:'1',offer_refresh:{status:'unavailable',reason:'sku_unavailable',at:'x',problem:'Wariant wyprzedany.',variants:[{sku_id:'1',stock:0,saleable:false},{sku_id:'2',stock:39,saleable:true}]}})).toEqual({text:'wybierz inny wariant AliExpress',detail:'Wariant wyprzedany.'});
 expect(offerGate({ready:true,red_flags:[]})).toBeNull();
});
it('znany termin ponad 14 dni nie zatrzymuje „Start”; słabe opinie i brak terminu w dniach — tak',()=>{
 const late='Dostawa do Polski według AliExpress: 12–18 dni — dłużej niż zasada „Wysyłka w 1 dzień roboczy, dostawa do 14 dni”. Sklep przyjmie termin tej oferty sam, bez potwierdzania — jeśli jest za długi, weź inną ofertę.';
 const weak='Słaby dostawca: 93 zamówień, ocena 4,6 (10 opinii) — poniżej minimum (500 zamówień i ocena 4,7).';
 const unknown='Dostawa do Polski według AliExpress: brak terminu w dniach (API: „90”) — AliExpress przez API nie podał terminu w dniach.';
 expect(offerGate({ready:true,red_flags:[late]})).toBeNull();
 const supplier={id:'d',status:'completed',result:{selected_product:{ready:true,product_id:'1',red_flags:[late]}}};
 expect(plan({...ready,supplier},{ads:ready.ads,supplier})).toMatchObject({kind:'start',stage:'research'});
 expect(offerGate({ready:true,red_flags:[late,weak]})).toEqual({text:'zaakceptuj ofertę AliExpress',detail:weak});
 expect(offerGate({ready:true,red_flags:[unknown]})).toEqual({text:'zaakceptuj ofertę AliExpress',detail:unknown});
 // Akceptacja sprzed zmiany (z flagą terminu) dalej obejmuje słabe opinie.
 expect(offerGate({ready:true,red_flags:[late,weak],red_flags_accepted:{at:'x',flags:[late,weak]}})).toBeNull();
});
it('po wygenerowanej marce: zatwierdza ją sam, buduje sklep, a kopie czekają na wybór reklam; „Własnych” nie zleca',()=>{
 expect(planFinish(facts({brand:{id:'b',status:'completed',approval:'pending',missing:null},store:{state:'none'},copies:work('choose')}))).toEqual({kind:'approve',stage:'brand',sessionId:'b'});
 expect(planFinish(facts({brand:{id:'b',status:'partial',approval:'pending',missing:'Brak logo.'}}))).toMatchObject({kind:'pause',stage:'brand',reason:expect.stringContaining('Brak logo.')});
 expect(planFinish(facts({brand:{id:'b',status:'running',approval:'pending',missing:null}}))).toEqual({kind:'wait',stage:'brand'});
 expect(planFinish(facts({store:{state:'none'},copies:work('choose')}))).toEqual({kind:'build',stage:'page'});
 // Sklep tego przebiegu usunięty przez człowieka: bez pętli zleceń — zatrzymanie z powodem.
 expect(planFinish(facts({store:{state:'none'},built:true}))).toMatchObject({kind:'pause',stage:'page',reason:expect.stringContaining('został usunięty')});
 // Bramka jak przy domenie: autopilot czeka włączony z czytelnym tekstem; sklep buduje się w tym czasie dalej.
 const pick=copyChoice({attempt:undefined,adsRunning:false,ads:4});
 expect(pick).toMatchObject({state:'choose',reason:expect.stringContaining('Reklamy konkurencji do wyboru: 4')});
 expect(planFinish(facts({store:{state:'working'},copies:pick}))).toEqual({kind:'gate',stage:'creatives',gate:'copy_pick',text:COPY_PICK_TEXT,detail:pick.reason});
 expect(COPY_PICK_TEXT).toBe('wybierz reklamy konkurencji do skopiowania');
 // Wybór reklam jest pierwszą decyzją po budowie sklepu — przed domeną i ceną (kopie pracują, gdy człowiek decyduje o sklepie).
 expect(planFinish(facts({store:{state:'wait',wait:'domain'},copies:pick}))).toMatchObject({kind:'gate',gate:'copy_pick'});
 // Po „Skopiuj wybrane” jest sesja kopii — autopilot czeka na nią i niczego sam nie zleca; po „Bez kopii” idzie dalej.
 expect(planFinish(facts({store:{state:'working'},copies:work('working')}))).toEqual({kind:'wait',stage:'creatives'});
 expect(copyChoice({attempt:'skip',adsRunning:false,ads:4})).toEqual({state:'done'});
 // Reklamy konkurencji jeszcze się pobierają — czekamy; nie ma czego kopiować — kopie gotowe bez bramki (jak dawniej).
 expect(copyChoice({attempt:undefined,adsRunning:true,ads:0})).toEqual({state:'working'});
 expect(copyChoice({attempt:undefined,adsRunning:false,ads:0})).toEqual({state:'done'});
 // Przebieg sprzed zmiany, w którym autopilotCopy już się wykonało (attempts.copy='1') — bez nowej bramki.
 expect(copyChoice({attempt:'1',adsRunning:false,ads:4})).toEqual({state:'done'});
 // Żaden plan nie zleca „Własnych” (zdjęcia, film) — robi je człowiek; trwająca praca „Własnych” wstrzymuje tylko wybór kreacji.
 for(const f of [facts({store:{state:'working'}}),facts({ownBusy:true}),facts({copies:work('done'),favorites:null})])expect(planFinish(f).kind).not.toBe('start');
 expect(planFinish(facts({ownBusy:true}))).toEqual({kind:'wait',stage:'creatives'});
 // Dawne „Własne” autopilota (przebieg sprzed zmiany): czekamy na nie, a po stanięciu — „Wznów”.
 expect(planFinish(facts({own:work('working')}))).toEqual({kind:'wait',stage:'creatives'});
 expect(planFinish(facts({store:{state:'working'},own:work('stuck','Proces agenta przerwał się.')}))).toMatchObject({kind:'gate',gate:'own',text:'wznów własne kreacje'});
});
it('decyzje człowieka: sklep (cena, domena, wysyłka), „Wznów” po wyczerpaniu prób, wybór kreacji; koniec, gdy zostaje tylko finał',()=>{
 expect(planFinish(facts({store:{state:'wait',wait:'price'},copies:work('working')}))).toEqual({kind:'gate',stage:'page',gate:'price',text:'zatwierdź cenę',detail:null});
 expect(planFinish(facts({store:{state:'wait',wait:'domain'}}))).toMatchObject({kind:'gate',gate:'domain',text:'kup domenę'});
 expect(planFinish(facts({store:{state:'wait',wait:'shipping'}}))).toMatchObject({kind:'gate',gate:'shipping',text:'wybierz wysyłkę'});
 expect(planFinish(facts({store:{state:'stuck',reason:'Limity AI wyczerpane — 3 automatyczne próby bez skutku.'}}))).toMatchObject({kind:'gate',gate:'store',text:'wznów sklep',detail:'Limity AI wyczerpane — 3 automatyczne próby bez skutku.'});
 expect(planFinish(facts({store:{state:'working'},copies:work('stuck','Skończyły się kredyty (Higgsfield).')}))).toMatchObject({kind:'gate',stage:'creatives',gate:'copies',text:'wznów kopie reklam'});
 // Wybór kreacji dopiero, gdy reklamy skończyły powstawać; w tym czasie sklep może się jeszcze budować.
 expect(planFinish(facts({store:{state:'working'},favorites:{missing:['pl-PL','de-DE'],none:false}}))).toEqual({kind:'gate',stage:'creatives',gate:'favorites',text:'wybierz kreacje do kampanii',
  detail:'Serduszko przy reklamach, które mają iść do kampanii: Polska, Niemcy.'});
 expect(planFinish(facts({favorites:{missing:[],none:true}}))).toMatchObject({kind:'gate',gate:'favorites',text:'przejrzyj kreacje'});
 expect(planFinish(facts({copies:work('working'),favorites:null}))).toEqual({kind:'wait',stage:'creatives'});
 // Zlecone tłumaczenia ulubionych „Własnych” albo odpowiedniki kopii jeszcze powstają: serduszka dojdą same — autopilot czeka.
 expect(planFinish(facts({favorites:null,translating:['de-DE']}))).toEqual({kind:'wait',stage:'creatives'});
 expect(planFinish(facts({store:{state:'working'}}))).toEqual({kind:'wait',stage:'page'});
 expect(planFinish(facts())).toEqual({kind:'done'});
});
it('stan sklepu: najnowsza pełna budowa; opublikowana któraś albo czekająca na „Opublikuj sklep” — gotowy',()=>{
 expect(storeFacts([])).toEqual({state:'none'});
 expect(storeFacts([{status:'building',error:null},{status:'ready',live:true}])).toEqual({state:'ready'});
 expect(storeFacts([{status:'awaiting_publish',priced:true,market_id:'pl-PL'}])).toEqual({state:'ready'});
 expect(storeFacts([{status:'awaiting_publish',priced:false,market_id:'pl-PL'}])).toEqual({state:'wait',wait:'price'});
 expect(storeFacts([{status:'awaiting_publish',priced:false,market_id:'de-DE'}])).toEqual({state:'ready'});
 expect(storeFacts([{status:'queued',error:'Cena czeka na Twoje zatwierdzenie w panelu.'}])).toEqual({state:'wait',wait:'price',reason:null});
 expect(storeFacts([{status:'blocked',error:'Agent zakończył zadanie: brak wyniku.'}])).toEqual({state:'stuck',reason:'Agent zakończył zadanie: brak wyniku.'});
 expect(storeFacts([{status:'reviewing',error:null}])).toEqual({state:'working'});
});
