import {it,expect} from 'vitest';
import {storeOperatorWait,storeProgress} from './store-progress';
it('waiting prerequisites, VM queues and resource retries cannot claim an agent is building or reviewing',()=>{
 expect(storeProgress({status:'building',error:'Najpierw przygotuj dane w panelu produktu: zatwierdzenie marki'})).toContain('zatwierdzenie marki');
 expect(storeProgress({status:'reviewing',execution_state:'queued',step_kind:'review'})).toBe('Codex czeka na maszynę');
 expect(storeProgress({status:'building',execution_state:'waiting',error:'Oczekiwanie na wolne miejsce wykonawcy; wznowienie tej samej sesji za minutę'})).toContain('wolne miejsce');
 expect(storeProgress({status:'building'})).toBe('Przygotowanie sklepu');
 expect(storeProgress({status:'reviewing',execution_state:'running'})).toBe('Codex sprawdza sklep');
 expect(storeProgress({status:'ready',execution_state:'processed'})).toBe('Sklep gotowy');
});
// Status queued w przygotowaniu sprzedaży z PRICE_WAIT w error pokazywał „Oczekiwanie na maszynę”.
it('sale setup waiting for the operator names the decision, never a machine',()=>{
 const price={status:'queued',build_mode:'full',sale_stage:'setup',execution_state:null,error:'Cena czeka na Twoje zatwierdzenie: w kroku „Cena” wpisz cenę (przelicznik podpowiada cenę AliExpress × 3 + dostawę) i kliknij „Zatwierdź cenę”.'};
 expect(storeProgress(price)).toMatch(/^Cena czeka na Twoje zatwierdzenie/);
 expect(storeOperatorWait(price)).toBe('price');
 expect(storeOperatorWait({status:'queued',error:'Wysyłka czeka na Twój wybór: w zakładce AliExpress wybierz opcję przesyłki.'})).toBe('shipping');
 expect(storeOperatorWait({status:'queued',error:'Oczekiwanie na zatwierdzenie domeny w panelu'})).toBe('domain');
 expect(storeOperatorWait({status:'queued',error:'Oczekiwanie na dane sprzedawcy w panelu: NIP'})).toBe('merchant');
 expect(storeOperatorWait({status:'building',error:'Najpierw przygotuj dane w panelu produktu: zatwierdzenie marki'})).toBe('product');
 // Praca maszyny i stany końcowe to nie decyzja człowieka.
 expect(storeOperatorWait({status:'queued',error:'Oczekiwanie na propozycje domen do zatwierdzenia w panelu'})).toBeNull();
 expect(storeOperatorWait({status:'building',error:'Oczekiwanie na wolne miejsce wykonawcy'})).toBeNull();
 expect(storeOperatorWait({status:'blocked',error:'Cena czeka na Twoje zatwierdzenie: …'})).toBeNull();
 // Przygotowanie sprzedaży bez kroku kreatora i bez czekania na decyzję to praca serwera, nie kolejka maszyny.
 expect(storeProgress({status:'queued',build_mode:'full',sale_stage:'setup',execution_state:null,error:null})).toBe('Przygotowanie sprzedaży');
 expect(storeProgress({status:'queued',build_mode:'full',sale_stage:'setup',execution_state:'processed',error:null})).toBe('Przygotowanie sprzedaży');
 expect(storeProgress({status:'queued',build_mode:'full',sale_stage:'sale',execution_state:'queued',step_kind:'build'})).toBe('Opus czeka na maszynę');
});
// Odbiór czekający na sprawną przeglądarkę środowiska to stan systemu z godziną,
// nie decyzja operatora i nie „Codex czeka na maszynę”.
it('odbiór czekający na środowisko: dosłowny stan z godziną, bez operator_wait',async()=>{
 const {storeSystemWait}=await import('./store-progress');
 const waiting={status:'reviewing',build_mode:'full',sale_stage:'sale',execution_state:'queued',step_kind:'review',error:'Odbiór czeka na sprawną przeglądarkę środowiska · ponowienie o 16:40'};
 expect(storeProgress(waiting)).toBe('Odbiór czeka na sprawną przeglądarkę środowiska · ponowienie o 16:40');
 expect(storeProgress({...waiting,build_mode:'visual_preview',sale_stage:'design'})).toBe(waiting.error);
 expect(storeOperatorWait(waiting)).toBeNull();
 expect(storeSystemWait(waiting)).toBe(waiting.error);
 expect(storeSystemWait({...waiting,status:'blocked'})).toBeNull();
 expect(storeSystemWait({...waiting,error:'Cena czeka na Twoje zatwierdzenie: …'})).toBeNull();
 expect(storeSystemWait({status:'reviewing',error:null})).toBeNull();
});
