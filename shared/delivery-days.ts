// Termin dostawy AliExpress w dniach — wspólny dla serwera (zasada sklepu, wybór wysyłki) i panelu (podpis „8–13 dni”). Bez zależności.
/** „8-14day”, „15-30 days”, „12day” → dni (szacunek AliExpress, nie obietnica). Tygodnie przeliczamy na dni („1-2 weeks” → 7–14);
 *  godzin i miesięcy nie zgadujemy — brak szacunku, więc zasady nie potwierdzają. */
export function deliveryDays(raw:unknown):{min_days:number|null;max_days:number|null}{
  const text=String(raw??''),none={min_days:null,max_days:null};
  if(/hour|month/i.test(text))return none;
  const unit=(u:string|undefined)=>/^w/i.test(u??'')?7:1;
  // Każdy koniec zakresu ma własną jednostkę („3 days to 1 week” → 3–7, „1w-3w”, „2 days to 5 days”); bez jednostki przy
  // początku obowiązuje jednostka końca („1-2 weeks” → 7–14).
  const m=/(\d{1,3})\s*([a-z]+)?\s*(?:-|–|~|to)\s*(\d{1,3})\s*([a-z]+)?/i.exec(text);
  if(m){const a=Number(m[1])*unit(m[2]??m[4]),b=Number(m[3])*unit(m[4]??m[2]);return {min_days:Math.min(a,b),max_days:Math.max(a,b)};}
  // Kilka liczb bez rozpoznanego zakresu: początek nie jest pełnym terminem.
  if((text.match(/\d+/g)??[]).length>1)return none;
  const one=/(\d{1,3})\s*(d|w)/i.exec(text);return one?{min_days:Number(one[1])*unit(one[2]),max_days:Number(one[1])*unit(one[2])}:none;
}
/** Górna granica zasady sklepu „dostawa do 14 dni” (backend/delivery-rule.ts DELIVERY_RULE) — tekst zasady i preferencja wyboru
 *  wysyłki, nie blokada. */
export const RULE_MAX_DAYS=14;
/** Znany termin dłuższy niż zasada sklepu — panel oznacza go kolorem ostrzeżenia przy opcjach dostawy. */
export const overDeliveryRule=(d:{max_days:number|null}|null|undefined)=>d?.max_days!=null&&d.max_days>RULE_MAX_DAYS;
