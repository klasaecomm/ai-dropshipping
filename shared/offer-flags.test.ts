import {expect,it} from 'vitest';
import {knownLongDeliveryFlag,offerFlags} from './offer-flags';
import {overDeliveryRule} from './delivery-days';

// Treści flag dostawy w kształcie zapisywanym przez system (selected_product.red_flags).
const RULE='„Wysyłka w 1 dzień roboczy, dostawa do 14 dni”';
const KNOWN=`Dostawa do Polski według AliExpress: 12–18 dni — dłużej niż zasada ${RULE}. Sklep przyjmie termin tej oferty sam, bez potwierdzania — jeśli jest za długi, weź inną ofertę.`;
const KNOWN_NOTE=`Dostawa do Polski według AliExpress: 14–16 dni — dłużej niż zasada ${RULE}. Sklep przyjmie termin tej oferty sam, bez potwierdzania (Anna 2026-10-28) — jeśli jest za długi, weź inną ofertę.`;
const KNOWN_OLD=`Dostawa do Polski według AliExpress: 9–16 dni — dłużej niż zasada ${RULE}. Sprawdź termin na stronie oferty; jeśli mieści się w 14 dniach, potwierdź go w zakładce Sklep („Potwierdzam do 14 dni”).`;
const UNKNOWN='Dostawa do Polski według AliExpress: brak terminu w dniach (API: „90”) — AliExpress przez API nie podał terminu w dniach. Sklep nie poda klientom nieznanego terminu: odśwież dane oferty albo sprawdź termin na stronie oferty i potwierdź go w panelu.';
const UNKNOWN_OLD=`Dostawa do Polski według AliExpress: 90 (CAINIAO_FULFILLMENT_STD) — dłużej niż zasada ${RULE} albo bez jasnego terminu. Sprawdź datę na stronie oferty.`;
const MIXED=`Dostawa do Polski według AliExpress: 12–18 dni, brak terminu w dniach (API: „90”) — dłużej niż zasada ${RULE}. Sklep przyjmie termin tej oferty sam, bez potwierdzania — jeśli jest za długi, weź inną ofertę.`;
const WEAK='Słaby dostawca: 93 zamówień, ocena 4,6 (10 opinii) — poniżej minimum (500 zamówień i ocena 4,7). To najlepsza znaleziona oferta; rozważ inną albo zaakceptuj.';

it('flaga znanego terminu ponad 14 dni to nie zastrzeżenie; brak terminu w dniach i inne flagi zostają',()=>{
  for(const flag of [KNOWN,KNOWN_NOTE,KNOWN_OLD])expect(knownLongDeliveryFlag(flag)).toBe(true);
  for(const flag of [UNKNOWN,UNKNOWN_OLD,MIXED,WEAK,'Dostawa do PL 20–30 dni',null,undefined,''])expect(knownLongDeliveryFlag(flag)).toBe(false);
});

it('zastrzeżenia oferty bez flagi terminu; akceptacja zapisana wcześniej obejmuje pozostałe',()=>{
  expect(offerFlags({red_flags:[KNOWN]})).toEqual({flags:[],accepted:false});
  expect(offerFlags({red_flags:[KNOWN_NOTE,WEAK]})).toEqual({flags:[WEAK],accepted:false});
  expect(offerFlags({red_flags:[UNKNOWN]}).flags).toEqual([UNKNOWN]);
  // Przyjęte przed zmianą razem z flagą terminu (i z dawnym dopiskiem) — nadal przyjęte.
  expect(offerFlags({red_flags:[KNOWN,WEAK],red_flags_accepted:{at:'x',flags:[KNOWN_NOTE,WEAK]}})).toEqual({flags:[WEAK],accepted:true});
  expect(offerFlags({red_flags:[KNOWN,WEAK],red_flags_accepted:{at:'x',flags:[KNOWN]}}).accepted).toBe(false);
  expect(offerFlags(null)).toEqual({flags:[],accepted:false});
});

it('termin ponad 14 dni do oznaczenia kolorem ostrzeżenia',()=>{
  expect(overDeliveryRule({max_days:15})).toBe(true);
  expect(overDeliveryRule({max_days:14})).toBe(false);
  expect(overDeliveryRule({max_days:null})).toBe(false);
  expect(overDeliveryRule(null)).toBe(false);
});
