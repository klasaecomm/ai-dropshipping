// Stała zasada dostawy sklepów: wysyłka w 1 dzień roboczy, dostawa do 14 dni.
// Strona, regulamin i maile zamówień podają tę zasadę, gdy szacunek AliExpress mieści się w 14 dniach. 14 dni nie blokuje
// niczego: znany termin do
// DELIVERY_ACCEPT_MAX_DAYS (90) dni przyjmuje sam sklep PL i każdy kraj, wycena kraju i wybór dostawcy (zamiennik odpada dopiero
// ponad 90 dni), a klient dostaje wtedy prawdziwy termin w języku swojego kraju (deliveryPromise; kraje — store-market.ts
// marketDeliveryPromise), nie fałszywe „do 14 dni”. 14 dni zostaje tekstem zasady i preferencją wyboru wysyłki (shippingScore).
import {deliveryDays,RULE_MAX_DAYS} from '../shared/delivery-days';
export {deliveryDays};

export const DELIVERY_RULE={dispatch_business_days:1,max_days:RULE_MAX_DAYS,text:'Wysyłka w 1 dzień roboczy, dostawa do 14 dni'} as const;
/** Twarda granica znanego terminu: do 90 dni przechodzi sam. */
export const DELIVERY_ACCEPT_MAX_DAYS=90;

/** Szacunek „najdłużej max_days dni” mieści się w zasadzie; brak szacunku jej nie potwierdza. */
export const meetsDeliveryRule=(d:{max_days:number|null}|null|undefined)=>d?.max_days!=null&&d.max_days<=DELIVERY_RULE.max_days;
/** Znany termin, który sklep przyjmuje (do 90 dni); brak terminu w dniach („90” z API) nie przechodzi. */
export const acceptsDeliveryTerm=(d:{max_days:number|null}|null|undefined)=>d?.max_days!=null&&d.max_days<=DELIVERY_ACCEPT_MAX_DAYS;
/**
 * Termin dostawy, który sklep PL podaje klientom przy cenie, w FAQ, regulaminie, na stronie zwrotów i w mailu (np. jedyna
 * usługa wybranej oferty to CAINIAO_STANDARD 8–17 dni — wtedy nie „dostawa do 14 dni”, tylko do 17).
 * Szacunek w zasadzie albo potwierdzenie operatorki ze strony oferty — stała zasada; znany dłuższy termin wybranej oferty do 90 dni —
 * jej termin w dniach (basis 'selected_offer'; bez warunku przyjęcia, bo taki termin przechodzi sam). Bez terminu
 * w dniach („90” to nie dni), ponad 90 dni i bez potwierdzenia operatorki nie ma czego obiecać: null, a sprzedaż czeka na odczyt
 * terminu albo decyzję operatorki.
 */
export type DeliveryPromise={max_days:number;text:string;basis:'rule'|'operator'|'selected_offer'};
export const deliveryPromiseText=(maxDays:number)=>maxDays<=DELIVERY_RULE.max_days?DELIVERY_RULE.text:`Wysyłka w ${DELIVERY_RULE.dispatch_business_days} dzień roboczy, dostawa do ${maxDays} dni`;
export function deliveryPromise(delivery:{max_days:number|null}|null|undefined,confirmation:{confirmed_by?:string}|null|undefined):DeliveryPromise|null{
  if(meetsDeliveryRule(delivery))return {max_days:DELIVERY_RULE.max_days,text:DELIVERY_RULE.text,basis:'rule'};
  if(confirmation?.confirmed_by==='operator')return {max_days:DELIVERY_RULE.max_days,text:DELIVERY_RULE.text,basis:'operator'};
  const days=delivery?.max_days;
  return days!=null&&acceptsDeliveryTerm(delivery)?{max_days:days,text:deliveryPromiseText(days),basis:'selected_offer'}:null;
}
/** Termin obiecany opłaconemu zamówieniu (dni od płatności) — alert „Paczka nie dotarła” liczy się od niego.
 *  Migawka kasy (delivery_promise_days), zamówienie sprzed niej — tekst obietnicy PL („dostawa do N dni”), potem szacunek z kasy
 *  (delivery_days: do 14 dni stała zasada, dłuższy — ten termin, jak w mailu); bez danych — stała zasada. */
export function orderPromisedDays(m:any):number{
  const saved=Number(m?.delivery_promise_days);if(Number.isInteger(saved)&&saved>0&&saved<=365)return saved;
  const said=/dostawa do (\d{1,3}) dni/.exec(String(m?.delivery_promise??''))?.[1];if(said)return Number(said);
  const max=Number(/^\d+-(\d+)$/.exec(String(m?.delivery_days??''))?.[1]);
  return Number.isFinite(max)&&max>DELIVERY_RULE.max_days?max:DELIVERY_RULE.max_days;
}
/** Opcja dostawy AliExpress (estimatedDeliveryTime) spełnia zasadę. */
export const optionMeetsDeliveryRule=(option:any)=>meetsDeliveryRule(deliveryDays(option?.estimatedDeliveryTime));
/** Opcja dostawy ze znanym terminem, który sklep przyjmuje (do 90 dni). */
export const optionAcceptsDelivery=(option:any)=>acceptsDeliveryTerm(deliveryDays(option?.estimatedDeliveryTime));

/** Najszybsze opcje dostawy (najkrótszy górny termin; bez terminu na końcu) — awaryjnie, gdy żadna nie mieści się w 30 dniach. */
export function fastestOptions<T>(options:T[]):T[]{
  const days=(o:any)=>deliveryDays(o?.estimatedDeliveryTime).max_days??Infinity;
  const best=Math.min(...options.map(days));return options.filter(o=>days(o)===best);
}
/**
 * Rozsądna wysyłka zamiast „zawsze najszybsza” (inaczej wygrywa droga opcja Premium tylko dlatego, że jako jedyna mieści się
 * w 14 dniach; cały koszt z dostawą ma być rozsądny).
 * Liczy się koszt w złotych plus dopłata za termin ponad zasadę sklepu: 10 zł za przekroczenie 14 dni i 2 zł za każdy dzień ponad 14.
 * Dłużej niż 30 dni tylko, gdy nic innego nie ma (darmowa 55–70 dni przegrywa z 4 zł i tygodniem). Brak terminu
 * („90”) liczymy jak 21 dni.
 */
export const SHIPPING_POLICY={over_rule_pln:10,per_day_pln:2,max_days:30,unknown_days:21} as const;
/** Koszt wysyłki w złotych z dopłatą za termin (niższy = lepszy). */
export function shippingScore(option:any,costPln:number){
  const d=deliveryDays(option?.estimatedDeliveryTime).max_days??SHIPPING_POLICY.unknown_days;
  return costPln+(d>DELIVERY_RULE.max_days?SHIPPING_POLICY.over_rule_pln+SHIPPING_POLICY.per_day_pln*(d-DELIVERY_RULE.max_days):0);
}
/** Najlepsza opcja według shippingScore; przy równym wyniku szybsza. costPln zwraca null, gdy nie ma kursu — wtedy kwota w walucie
 *  AliExpress, o ile wszystkie opcje są w jednej walucie (inaczej taka opcja przegrywa). */
export function reasonableShipping<T>(options:T[],costPln:(option:T)=>number|null=()=>null):T|null{
  if(!options.length)return null;
  const days=(o:any)=>deliveryDays(o?.estimatedDeliveryTime).max_days;
  const oneCurrency=new Set(options.map((o:any)=>String(o?.freightCurrency??'').toUpperCase())).size<=1;
  const cost=(o:T)=>{const pln=costPln(o);if(pln!=null)return pln;const raw=Number((o as any)?.freightAmount);return raw===0?0:oneCurrency&&Number.isFinite(raw)?raw:Infinity;};
  const inLimit=options.filter(o=>(days(o)??SHIPPING_POLICY.unknown_days)<=SHIPPING_POLICY.max_days);
  const pool=inLimit.length?inLimit:fastestOptions(options);
  return [...pool].sort((a,b)=>shippingScore(a,cost(a))-shippingScore(b,cost(b))||(days(a)??Infinity)-(days(b)??Infinity))[0];
}
/** Przelicznik kwot AliExpress na złote po kursie NBP (null bez kursu). */
export const plnConverter=(fx:{rates:Record<string,number>}|null|undefined)=>(value:unknown,currency:unknown)=>{
  const n=Number(value);if(!Number.isFinite(n)||n<0)return null;if(n===0)return 0;
  const c=String(currency??'').toUpperCase();const rate=c==='PLN'?1:fx?.rates?.[c];return rate?n*rate:null;
};
/** Czerwona uwaga o terminie dla operatorki. AliExpress przez API (stare zapytanie o fracht w aliexpress-exchange) przy wysyłce
 *  z magazynu AliExpress podaje samo „90” — to nie jest termin w dniach, a strona oferty pokazuje np. „Dostawa w ciągu 7 dni”
 *  Nie piszemy więc „dłużej niż 14 dni”, tylko że API nie podało terminu.
 *  Bez autora i daty decyzji w treści: tekst jest dawną flagą bez
 *  dopisku, więc flagi przyjęte przed zmianą nadal się z nią zgadzają (shared/public-text.ts).
 *  Znany termin (gałąź known) nie jest zastrzeżeniem wybranej oferty (shared/offer-flags.ts): zostaje powodem
 *  przy pozostałych ofertach (proposals) i uwagą etapu, a panel pokazuje taki termin kolorem ostrzeżenia przy opcjach dostawy. */
export function deliveryFlag(options:any[]){
  const parts=[...new Set(options.map((o:any)=>{const d=deliveryDays(o?.estimatedDeliveryTime);return d.max_days==null?`brak terminu w dniach (API: „${String(o?.estimatedDeliveryTime??'—')}”)`:`${d.min_days}–${d.max_days} dni`;}))];
  const days=options.map((o:any)=>deliveryDays(o?.estimatedDeliveryTime)),known=days.some(d=>d.max_days!=null);
  // Same terminy ponad 90 dni: sklep ich nie przyjmie — to zastrzeżenie, nie gałąź known (shared/offer-flags.ts).
  if(known&&days.every(d=>d.max_days!=null&&!acceptsDeliveryTerm(d)))return `Dostawa do Polski według AliExpress: ${parts.join(', ')} — dłużej niż ${DELIVERY_ACCEPT_MAX_DAYS} dni. Sklep nie przyjmie takiego terminu: weź inną ofertę.`;
  return `Dostawa do Polski według AliExpress: ${parts.join(', ')} — ${known?`dłużej niż zasada „${DELIVERY_RULE.text}”. Sklep przyjmie termin tej oferty sam, bez potwierdzania — jeśli jest za długi, weź inną ofertę.`:'AliExpress przez API nie podał terminu w dniach. Sklep nie poda klientom nieznanego terminu: odśwież dane oferty albo sprawdź termin na stronie oferty i potwierdź go w panelu.'}`;
}
/** Powód blokady sprzedaży, gdy szacunek AliExpress dla kraju klienta nie daje terminu do 90 dni (null = sklep go przyjmuje). Termin
 *  ponad 14 dni nie jest już powodem. Początki komunikatów zostają (deliveryBlock rozpoznaje blokadę terminu),
 *  a dawny powód „…, a zasada sklepu to …” rozpoznaje jednorazowe ponowienie (store-versions.ts OLD_RULE_REFUSAL). */
export function deliveryRuleProblem(d:{max_days:number|null}|null|undefined,country:string){
  if(acceptsDeliveryTerm(d))return null;
  return d?.max_days==null
    ?`AliExpress nie podał terminu dostawy do kraju ${country} — sklep nie poda klientom terminu, którego nie zna. Wybierz ofertę z potwierdzonym terminem dostawy w dniach.`
    :`Dostawa AliExpress do kraju ${country} trwa do ${d.max_days} dni, a sklep przyjmuje dostawę najdłużej do ${DELIVERY_ACCEPT_MAX_DAYS} dni. Wybierz ofertę z dostawą do ${DELIVERY_ACCEPT_MAX_DAYS} dni.`;
}
