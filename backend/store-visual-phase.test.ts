// Etap wyglądu bez sprzeczności: kontrakt budowy każe pokazać komunikat podglądu przy koszyku i linkach
// prawnych, a odbiór wyglądu oblewał go jako napis o tym, jak powstała strona (7996, Noho: blokada po trzech odbiorach).
import {describe,expect,it} from 'vitest';
import {STORE_VISUAL_BUILD_INSTRUCTION,STORE_VISUAL_REVIEW_INSTRUCTION} from './store-visual-instructions';
import {STORE_SALE_BUILD_INSTRUCTION,STORE_SALE_REVIEW_INSTRUCTION} from './store-sale-instructions';

describe('etap wyglądu', () => {
  it('odbiór wyglądu nie oblewa komunikatu, którego wymaga budowa, i nie sprawdza kasy', () => {
    expect(STORE_VISUAL_BUILD_INSTRUCTION).toContain('otwiera komunikat „Podgląd testowy — zakup niedostępny”. To jedyny dozwolony napis o podglądzie');
    expect(STORE_VISUAL_REVIEW_INSTRUCTION).toMatch(/„Podgląd testowy — zakup niedostępny” po kliknięciu końcowego przycisku koszyka albo linku prawnego w stopce jest wymagany[\s\S]*nie oblewa product_brand ani interactions/);
    expect(STORE_VISUAL_REVIEW_INSTRUCTION).toContain('Kasy, płatności, stron prawnych ani maili w tym etapie nie sprawdzasz');
  });
  it('sklep do sprzedaży nie ma komunikatu podglądu, a jego odbiór dalej oblewa taki napis', () => {
    expect(STORE_SALE_BUILD_INSTRUCTION).not.toContain('Podgląd testowy — zakup niedostępny');
    expect(STORE_SALE_REVIEW_INSTRUCTION).toContain('„podgląd testowy”');
    expect(STORE_SALE_REVIEW_INSTRUCTION).not.toContain('Etap wyglądu nie ma sprzedaży');
  });
});
