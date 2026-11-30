import {isSystemWait} from './store-review-repeat';
const labels:Record<string,string>={queued:'Oczekiwanie na maszynę',building:'Opus buduje sklep',reviewing:'Codex sprawdza sklep',repairing:'Opus poprawia sklep',awaiting_publish:'Oczekiwanie na zatwierdzenie publikacji',publishing:'Publikowanie sklepu',ready:'Sklep gotowy',blocked:'Budowa wymaga uzupełnienia',failed:'Budowa nie powiodła się'};
// Oczekiwanie na człowieka albo fakt (domena, dane sprzedawcy, płatność testowa, Poczta) pokazujemy dosłownie — postęp
// nie może twierdzić, że czeka na maszynę albo że agent pracuje. Dotyczy też publikacji.
const WAITING=/^(Najpierw przygotuj|Oczekiwanie|Wstrzymane|Czeka|Cena czeka|Wysyłka czeka|Odbiór czeka)/;
const ACTIVE=['queued','building','repairing','reviewing','publishing'];
/**
 * Decyzja człowieka, na którą czeka sklep w toku (bez tego panel pokazuje naraz „Wygląd gotowy”, „Oczekiwanie na maszynę” i kartę
 * ceny). Runtime przy IntegrationNotReady zostawia status queued i zapisuje powód w error — to nie praca
 * maszyny. price/shipping — PRICE_WAIT i SHIPPING_WAIT (store-runtime), domain — zatwierdzenie domeny albo konto Cloudflare,
 * merchant — dane sprzedawcy, product — dane produktu w panelu.
 */
export type OperatorWait='price'|'shipping'|'domain'|'merchant'|'product';
export function storeOperatorWait(row:{status?:string|null;error?:string|null}):OperatorWait|null{
 if(!ACTIVE.includes(String(row.status)))return null;
 const error=String(row.error??'');
 if(/^Cena czeka na Twoje zatwierdzenie/.test(error))return 'price';
 if(/^Wysyłka czeka na Twój wybór/.test(error))return 'shipping';
 if(/^Oczekiwanie na (zatwierdzenie domeny|działanie w koncie Cloudflare)/.test(error))return 'domain';
 if(/^Oczekiwanie na dane sprzedawcy/.test(error))return 'merchant';
 if(/^Najpierw przygotuj dane w panelu produktu/.test(error))return 'product';
 return null;
}
/**
 * Oczekiwanie na system, nie na człowieka: odbiór czeka na sprawną przeglądarkę
 * środowiska albo na wznowienie sesji po limicie modelu/czasu/utracie maszyny i sam ruszy o podanej godzinie (store-review-repeat.ts). Panel pokazuje ten tekst jako stan sklepu — nigdy jako
 * „Czeka na Ciebie” ani decyzję (operator_wait).
 */
export function storeSystemWait(row:{status?:string|null;error?:string|null}):string|null{
 return ACTIVE.includes(String(row.status))&&isSystemWait(row.error)?String(row.error):null;
}
export function storeProgress(row:any){
 const active=ACTIVE.includes(row.status);
 if(active&&WAITING.test(row.error||''))return row.error;
 if(active&&row.build_mode==='full'&&row.sale_stage==='design')return row.status==='reviewing'?'Sprawdzanie wyglądu sklepu':row.status==='repairing'?'Poprawianie wyglądu sklepu':'Przygotowanie wyglądu sklepu';
 if(['awaiting_publish','publishing'].includes(row.status))return labels[row.status];
 if(active&&row.execution_state==='waiting')return 'Oczekiwanie na automatyczne wznowienie';
 if(active&&['queued','pending'].includes(row.execution_state))return row.step_kind==='review'?'Codex czeka na maszynę':'Opus czeka na maszynę';
 if(active&&!row.execution_state&&row.status!=='queued')return 'Przygotowanie sklepu';
 // Przygotowanie sprzedaży po wyglądzie (sale_stage setup) bez kroku kreatora to praca serwera (domena, oferta, integracje),
 // nie kolejka do maszyny agenta.
 if(row.status==='queued'&&row.sale_stage==='setup')return 'Przygotowanie sprzedaży';
 // Wersja językowa: agent tłumaczy gotową stronę, a nie buduje jej od nowa.
 if(row.translation_of&&['building','repairing'].includes(row.status))return row.status==='building'?'Opus tłumaczy sklep':'Opus poprawia tłumaczenie';
 return labels[row.status]||row.status;
}
