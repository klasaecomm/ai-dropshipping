import {expect,it} from 'vitest';
import {DELIVERY_RULE,deliveryFlag,deliveryPromise,deliveryPromiseText,fastestOptions,orderPromisedDays,reasonableShipping,shippingScore} from './delivery-rule';
import {withoutInternalNote} from '../shared/public-text';
import {knownLongDeliveryFlag} from '../shared/offer-flags';
it('bez opcji w zasadzie bierzemy najszybszą, nie darmową 55–70 dni',()=>{
 const options=[{serviceName:'AE_CN_SUPER_ECONOMY_G',freightAmount:0,estimatedDeliveryTime:'55-70day'},{serviceName:'CAINIAO_ECONOMY',freightAmount:9.60,estimatedDeliveryTime:'18-25day'},{serviceName:'CAINIAO_STANDARD',freightAmount:31.40,estimatedDeliveryTime:'8-18day'}];
 expect(fastestOptions(options).map(o=>o.serviceName)).toEqual(['CAINIAO_STANDARD']);
 expect(fastestOptions([{estimatedDeliveryTime:'90'},{estimatedDeliveryTime:'7-13day',serviceName:'X'}]).map((o:any)=>o.serviceName)).toEqual(['X']);
});
it('samo „90” z API to brak terminu, nie „dłużej niż 14 dni” (strona oferty: „Dostawa w ciągu 7 dni”)',()=>{
 const flag=deliveryFlag([{serviceName:'CAINIAO_FULFILLMENT_STD',estimatedDeliveryTime:'90'}]);
 expect(flag).toContain('brak terminu w dniach (API: „90”)');expect(flag).toContain('nie podał terminu');expect(flag).not.toContain('dłużej');
 expect(deliveryFlag([{estimatedDeliveryTime:'18-25day'}])).toContain('18–25 dni — dłużej niż zasada');
 // Znany termin to nie zastrzeżenie wybranej oferty; brak terminu w dniach zostaje.
 expect(knownLongDeliveryFlag(deliveryFlag([{estimatedDeliveryTime:'18-25day'}]))).toBe(true);
 expect(knownLongDeliveryFlag(deliveryFlag([{estimatedDeliveryTime:'8-18day'},{estimatedDeliveryTime:'20day'}]))).toBe(true);
 expect(knownLongDeliveryFlag(flag)).toBe(false);
 expect(knownLongDeliveryFlag(deliveryFlag([{estimatedDeliveryTime:'18-25day'},{estimatedDeliveryTime:'90'}]))).toBe(false);
 // Same terminy ponad 90 dni: sklep ich nie przyjmie — zostaje zastrzeżeniem oferty.
 expect(deliveryFlag([{estimatedDeliveryTime:'60-95day'}])).toBe('Dostawa do Polski według AliExpress: 60–95 dni — dłużej niż 90 dni. Sklep nie przyjmie takiego terminu: weź inną ofertę.');
 expect(knownLongDeliveryFlag(deliveryFlag([{estimatedDeliveryTime:'60-95day'}]))).toBe(false);
 expect(knownLongDeliveryFlag(deliveryFlag([{estimatedDeliveryTime:'60-95day'},{estimatedDeliveryTime:'30-45day'}]))).toBe(true);
});
it('flaga dostawy bez autora i daty decyzji; zapisane flagi z dopiskiem czytają się tak samo jak nowe',()=>{
 const flag=deliveryFlag([{estimatedDeliveryTime:'13-23day'}]);
 expect(flag).toBe('Dostawa do Polski według AliExpress: 13–23 dni — dłużej niż zasada „Wysyłka w 1 dzień roboczy, dostawa do 14 dni”. Sklep przyjmie termin tej oferty sam, bez potwierdzania — jeśli jest za długi, weź inną ofertę.');
 expect(flag).not.toMatch(/operatork|2026-/);
 const saved='Dostawa do Polski według AliExpress: 13–23 dni — dłużej niż zasada „Wysyłka w 1 dzień roboczy, dostawa do 14 dni”. Sklep przyjmie termin tej oferty sam, bez potwierdzania (operatorka 2026-10-28) — jeśli jest za długi, weź inną ofertę.';
 expect(withoutInternalNote(saved)).toBe(flag);
 // Imiona w danych (sprzedawca, sklep) i nawiasy bez daty decyzji zostają.
 expect(withoutInternalNote('Sprzedawca: Anna Shop (Ewa Store) — 7 dni (API: „90”)')).toBe('Sprzedawca: Anna Shop (Ewa Store) — 7 dni (API: „90”)');
 expect(withoutInternalNote('Wybór (decyzja operatorki 2026-10-10) i (operatorka 2026-10-08) zostaje faktem.')).toBe('Wybór i zostaje faktem.');
});

it('termin dla klienta: zasada w 14 dniach, dłuższy termin wybranej oferty do 90 dni, bez terminu — nic do obiecania',()=>{
 expect(deliveryPromise({max_days:13},null)).toEqual({max_days:14,text:DELIVERY_RULE.text,basis:'rule'});
 expect(deliveryPromise({max_days:14},{confirmed_by:'selected_offer'})).toEqual({max_days:14,text:'Wysyłka w 1 dzień roboczy, dostawa do 14 dni',basis:'rule'});
 // Jedyna usługa wybranej oferty 8–17 dni — sklep pisze 17 dni, nie fałszywe „do 14 dni”.
 expect(deliveryPromise({max_days:17},{confirmed_by:'selected_offer'})).toEqual({max_days:17,text:'Wysyłka w 1 dzień roboczy, dostawa do 17 dni',basis:'selected_offer'});
 // Operatorka sprawdziła stronę oferty i potwierdziła do 14 dni — jej decyzja, także przy szacunku API „90”.
 expect(deliveryPromise(null,{confirmed_by:'operator'})).toEqual({max_days:14,text:DELIVERY_RULE.text,basis:'operator'});
 // „90” bez jednostki to brak terminu: żadnych 90 dni ani domyślnych 14 dni.
 for(const confirmation of [null,{confirmed_by:'selected_offer'}])expect(deliveryPromise(null,confirmation)).toBeNull();
 expect(deliveryPromise({max_days:null},{confirmed_by:'selected_offer'})).toBeNull();
 // Znany termin do 90 dni przechodzi sam — także bez zapisanego przyjęcia; ponad 90 dni nie ma czego obiecać.
 expect(deliveryPromise({max_days:18},null)).toEqual({max_days:18,text:'Wysyłka w 1 dzień roboczy, dostawa do 18 dni',basis:'selected_offer'});
 expect(deliveryPromise({max_days:90},null)?.text).toBe('Wysyłka w 1 dzień roboczy, dostawa do 90 dni');
 expect(deliveryPromise({max_days:91},{confirmed_by:'selected_offer'})).toBeNull();
 expect(deliveryPromiseText(9)).toBe(DELIVERY_RULE.text);expect(deliveryPromiseText(30)).toBe('Wysyłka w 1 dzień roboczy, dostawa do 30 dni');
 expect(deliveryFlag([{estimatedDeliveryTime:'90'}])).toContain('Sklep nie poda klientom nieznanego terminu');expect(deliveryFlag([{estimatedDeliveryTime:'90'}])).not.toContain('przyjmie termin');
});

it('rozsądna wysyłka: koszt w złotych plus 10 zł za przekroczenie 14 dni i 2 zł za dzień, nie ponad 30 dni',()=>{
 const o=(name:string,amount:number,time:string)=>({serviceName:name,freightAmount:amount,freightCurrency:'PLN',estimatedDeliveryTime:time});
 expect(shippingScore(o('A',5,'8-14day'),5)).toBe(5);
 expect(shippingScore(o('B',5,'10-20day'),5)).toBe(5+10+12);
 expect(shippingScore(o('C',5,'90'),5)).toBe(5+10+14);// brak terminu jak 21 dni
 const cost=(x:any)=>x.freightAmount;
 // Darmowa w 18 dni lepsza niż 60 zł w 10 dni; 25 zł w 12 dni lepsze niż darmowa 60 dni (ponad 30 dni odpada).
 expect(reasonableShipping([o('FREE',0,'12-18day'),o('PREMIUM',60,'6-10day')],cost)?.serviceName).toBe('FREE');
 expect(reasonableShipping([o('SLOW',0,'45-60day'),o('PAID',25,'8-12day')],cost)?.serviceName).toBe('PAID');
 // Tylko ponad 30 dni: najszybsza.
 expect(reasonableShipping([o('X',0,'45-60day'),o('Y',3,'35-40day')],cost)?.serviceName).toBe('Y');
 // Bez kursu i w jednej walucie: kwoty AliExpress; w różnych walutach opcja bez kursu przegrywa.
 const usd=(name:string,amount:number,time:string)=>({serviceName:name,freightAmount:amount,freightCurrency:'USD',estimatedDeliveryTime:time});
 expect(reasonableShipping([usd('STD',11.06,'13-16day'),usd('PREMIUM',58.4,'8-12day')])?.serviceName).toBe('STD');
 expect(reasonableShipping([])).toBeNull();
});

it('alert spóźnionej paczki liczy się od terminu obiecanego temu zamówieniu, nie od stałych 14 dni',()=>{
 expect(orderPromisedDays({delivery_promise:'Odeslání do 1 pracovního dne, doručení do 20 dnů',delivery_promise_days:'20',delivery_days:'8-20'})).toBe(20);
 // Zamówienie sprzed migawki dni: tekst obietnicy PL, potem szacunek z kasy (do 14 dni — zasada), bez danych — zasada.
 expect(orderPromisedDays({delivery_promise:'Wysyłka w 1 dzień roboczy, dostawa do 17 dni',delivery_days:'8-17'})).toBe(17);
 expect(orderPromisedDays({delivery_promise:DELIVERY_RULE.text,delivery_days:'8-18'})).toBe(14);
 expect(orderPromisedDays({delivery_days:'12-31'})).toBe(31);expect(orderPromisedDays({delivery_days:'8-13'})).toBe(14);
 for(const m of [null,{},{delivery_days:'90'},{delivery_promise_days:'abc'}])expect(orderPromisedDays(m)).toBe(14);
});
