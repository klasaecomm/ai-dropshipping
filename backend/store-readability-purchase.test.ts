// Czytelność i jedno wyraźne miejsce zakupu: budowa wyglądu i sprzedaży dostaje obie zasady z samokontrolą,
// odbiór oblewa zasłonięty tekst i zakup ukryty pod animacją, a wersja językowa zachowuje układ źródła i pilnuje tylko czytelności.
import {describe,expect,it} from 'vitest';
import {STORE_PURCHASE_PLACES_RULE,STORE_PURCHASE_PLACES_REVIEW} from './store-instructions';
import {STORE_VISUAL_BUILD_INSTRUCTION,STORE_VISUAL_REVIEW_INSTRUCTION,VISUAL_READABILITY,VISUAL_READABILITY_REVIEW} from './store-visual-instructions';
import {STORE_SALE_BUILD_INSTRUCTION,STORE_SALE_REVIEW_INSTRUCTION} from './store-sale-instructions';
import {STORE_TRANSLATION_BUILD_INSTRUCTION,STORE_TRANSLATION_REVIEW_INSTRUCTION} from './store-translation-instructions';

describe('czytelność i miejsce zakupu w poleceniach sklepu', () => {
  it('budowa wyglądu i sprzedaży dostaje obie zasady z samokontrolą', () => {
    for (const text of [STORE_VISUAL_BUILD_INSTRUCTION, STORE_SALE_BUILD_INSTRUCTION]) {
      expect(text).toContain(VISUAL_READABILITY);
      expect(text).toContain(STORE_PURCHASE_PLACES_RULE);
      // Szablon i porównanie par nie mogą kazać odtworzyć zasłoniętego tekstu ani przycisków zakupu z animacji.
      expect(text).toContain('mają w swoim zakresie pierwszeństwo przed szablonem');
      expect(text).toContain('gdy szablon zasłania tekst, nie odtwarzasz tego');
    }
    expect(VISUAL_READABILITY).toContain('self-check/readability.json');
    expect(VISUAL_READABILITY).toMatch(/w KAŻDYM momencie przewijania, także w środku animacji/);
    expect(VISUAL_READABILITY).toContain('nie usuwaj animacji ani sekcji');
    expect(STORE_PURCHASE_PLACES_RULE).toContain('self-check/purchase-map.json');
    // Napis zakupu: „Kup teraz”, który dodaje i otwiera koszyk z wyborem kolorów — nie „Dodaj do koszyka”.
    expect(STORE_PURCHASE_PLACES_RULE).toMatch(/jeden napis: „Kup teraz” w języku sklepu/);
    expect(STORE_PURCHASE_PLACES_RULE).toMatch(/bez mieszania z „Dodaj do koszyka”/);
    expect(STORE_PURCHASE_PLACES_RULE).toMatch(/otwiera koszyk[\s\S]*dobiera inne kolory/);
    expect(STORE_PURCHASE_PLACES_REVIEW).toContain('przycisk zakupu z innym napisem niż „Kup teraz”');
    expect(STORE_PURCHASE_PLACES_RULE).toMatch(/Element bez napisu o kupowaniu lub koszyku nigdy nie zmienia koszyka/);
  });

  it('odbiór wyglądu i sprzedaży oblewa zasłonięty tekst i zakup poza sekcją zakupu, ale nie poprawkę jako odstępstwo', () => {
    for (const text of [STORE_VISUAL_REVIEW_INSTRUCTION, STORE_SALE_REVIEW_INSTRUCTION]) {
      expect(text).toContain(VISUAL_READABILITY_REVIEW);
      expect(text).toContain(STORE_PURCHASE_PLACES_REVIEW);
    }
    expect(VISUAL_READABILITY_REVIEW).toMatch(/failed visual_desktop\/visual_mobile[\s\S]*nie jest odstępstwem od szablonu w \(1\)/);
    expect(VISUAL_READABILITY_REVIEW).toContain('drobne niedoskonałości marginesów');
    expect(STORE_PURCHASE_PLACES_REVIEW).toMatch(/To failed interactions: kliknięcie takiego elementu dodaje do koszyka/);
    expect(STORE_PURCHASE_PLACES_REVIEW).toMatch(/Nie oblewa: przycisk z napisem, który płynnie przewija do sekcji zakupu/);
    expect(STORE_VISUAL_REVIEW_INSTRUCTION).toContain('jednym wyraźnym miejscem zakupu');
  });

  it('wersja językowa zachowuje układ źródła: bez zasady miejsc zakupu, z czytelnością dłuższego tekstu', () => {
    for (const text of [STORE_TRANSLATION_BUILD_INSTRUCTION, STORE_TRANSLATION_REVIEW_INSTRUCTION]) {
      expect(text).not.toContain(STORE_PURCHASE_PLACES_RULE);
      expect(text).not.toContain(STORE_PURCHASE_PLACES_REVIEW);
      expect(text).not.toContain(VISUAL_READABILITY);
      expect(text).toContain('(czytelność');
    }
  });
});
