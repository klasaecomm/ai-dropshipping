// Zastrzeżenia wybranej oferty AliExpress (selected_product.red_flags) — wspólne dla panelu (karta „Oferta wymaga akceptacji”,
// „Przyjęte odstępstwa”) i autopilota (offerGate, bramka „Start”).
//
// Znany termin dostawy dłuższy niż 14 dni to nie zastrzeżenie:
// wybraną ofertę z takim terminem sklep i tak przyjmuje sam (deliveryPromise basis 'selected_offer', klienci widzą „dostawa do
// 18 dni”), a „Akceptuj ofertę” niczego nie zmieniał, tylko trzymał „Start”. Taki termin panel oznacza kolorem ostrzeżenia przy
// opcjach dostawy. Flaga zostaje w zapisanych wynikach sprzed zmiany, więc odfiltrowujemy ją przy odczycie. Flaga „AliExpress przez
// API nie podał terminu w dniach” (samo „90”) zostaje zastrzeżeniem: tam sprzedaż naprawdę czeka na termin albo operatorkę.
import {withoutInternalNote} from './public-text';

// Gałąź `known` z deliveryFlag (backend/delivery-rule.ts): same terminy w dniach, np. „12–18 dni — dłużej niż zasada …”, także
// dawne treści („Sprawdź termin na stronie oferty…”, dopisek „”). Nie obejmuje „90 — … albo bez jasnego terminu”
// ani „brak terminu w dniach (API: …)”.
const KNOWN_LONG_DELIVERY=/^Dostawa do Polski według AliExpress: \d+–\d+ dni(?:, \d+–\d+ dni)* — dłużej niż zasada /;

/** Flaga o znanym terminie dostawy dłuższym niż 14 dni — nie wymaga akceptacji. */
export const knownLongDeliveryFlag=(flag:unknown)=>KNOWN_LONG_DELIVERY.test(String(flag??''));

const list=(value:unknown):unknown[]=>Array.isArray(value)?value:[];
/** Zastrzeżenia do „Akceptuj ofertę” (bez wewnętrznych dopisków i bez flagi znanego terminu) i czy wszystkie są już przyjęte.
 *  Akceptacja zapisana wcześniej (red_flags_accepted.flags, także z flagą terminu) dalej obejmuje pozostałe zastrzeżenia. */
export function offerFlags(sp:any):{flags:string[];accepted:boolean}{
  const flags=list(sp?.red_flags).map(flag=>withoutInternalNote(String(flag))).filter(flag=>!knownLongDeliveryFlag(flag));
  const accepted=new Set(list(sp?.red_flags_accepted?.flags).map(flag=>withoutInternalNote(String(flag))));
  return {flags,accepted:!!sp?.red_flags_accepted&&flags.every(flag=>accepted.has(flag))};
}
