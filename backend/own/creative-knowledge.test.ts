import { describe, expect, it } from 'vitest';
import { napisyZPromptu, poleceniePoprawki, poprawkaZOcena, ZASADA_DOWODOW, zastrzezeniaWTekstach } from './creative-knowledge';

// Opis sceny kreacji „przed i po”, z której wyszły angielskie wstawki na grafice.
const prompt = `Left panel shows a dim desk with a laptop in shadow, with the label "PRZED". Right panel shows the same desk evenly lit by the lamp, with the label "PO". In the right panel, a hand is midway through tilting the lamp head. SPECIFIC TEXT REQUIREMENTS: top hook "Wieczór przy biurku. Za ciemno?" in large bold humanist sans-serif, left aligned; supporting headline immediately below "Wystarczy jedna lampka, żeby widzieć klawiaturę." in medium-weight humanist sans-serif; panel labels "PRZED" and "PO" in compact bold sans-serif; slogan below the panels "Jasne biurko. Spokojna głowa." in bold sans-serif; benefit lines "Światło tam, gdzie piszesz", "Ramię składa się płasko", "Trzy poziomy jasności" in regular sans-serif; CTA "Zobacz lampkę" centered in the button; disclosure "Wizualizacja zastosowania" directly below the paired panels; graphic background #F7F3EC.`;

describe('napisy na kreację z opisu sceny', () => {
  it('czyta cytaty parami — tekst MIĘDZY cytatami (instrukcja układu) nie jest napisem', () => {
    const napisy = napisyZPromptu(prompt);
    expect(napisy).toEqual([
      'Wieczór przy biurku. Za ciemno?',
      'Wystarczy jedna lampka, żeby widzieć klawiaturę.',
      'Jasne biurko. Spokojna głowa.',
      'Światło tam, gdzie piszesz',
      'Ramię składa się płasko',
      'Trzy poziomy jasności',
      'Zobacz lampkę',
      'Wizualizacja zastosowania',
    ]);
    for (const n of napisy) expect(n).not.toMatch(/sans-serif|In the right panel|slogan below/i);
  });

  it('apostrof w słowie to nie cudzysłów, a angielska instrukcja w cudzysłowie nie jest napisem', () => {
    expect(napisyZPromptu(`the lamp's arm and "Światło w sekundę" at the top`)).toEqual(['Światło w sekundę']);
    expect(napisyZPromptu(`"Sitko robi różnicę." " At the bottom place " text in bold below the panel`)).toEqual(['Sitko robi różnicę.']);
    expect(napisyZPromptu(`„Polskie cudzysłowy działają” i "Druga linia tekstu"`)).toEqual(['Polskie cudzysłowy działają', 'Druga linia tekstu']);
    // Pojedyncze słowo bez polskiego znaku i kolor to opis stylu, nie napis.
    expect(napisyZPromptu(`a 'negotiator' posture, color "#1F3A5F"`)).toEqual([]);
  });
});

describe('poprawkaZOcena: ogólne „popraw całą kreację” dostaje usterki z oceny', () => {
  it('dokłada usterki i właściwe napisy, każe usunąć angielskie instrukcje składu', () => {
    const t = poprawkaZOcena('popraw całą kreację', ['pod panelami widnieje „in compact bold sans-serif; slogan below the panels”'], ['Gdzie to światło?', 'Zobacz lampkę']);
    expect(t).toContain('popraw całą kreację');
    expect(t).toContain('slogan below the panels');
    expect(t).toContain('„Gdzie to światło?”, „Zobacz lampkę”');
    expect(t).toMatch(/angielski albo wyglądający jak instrukcja składu/);
  });
  it('bez usterek zostaje sama prośba operatorki', () => {
    expect(poprawkaZOcena('logo w prawym dolnym rogu', [], ['A'])).toBe('logo w prawym dolnym rogu');
  });
  it('polecenie poprawki nie każe zostawiać angielskich napisów', () => {
    expect(poleceniePoprawki('x')).toMatch(/napis po angielsku albo wyglądający jak instrukcja dla grafika zawsze usuń/);
  });
});

describe('zasada dowodów: brak potwierdzenia = nie obiecujemy, nigdy „nie mamy danych” na reklamie', () => {
  it('trafia do pomysłów, kopii konkurencji i autopoprawek', async () => {
    const { conceptSystem, autoFixText } = await import('./prompts');
    const { promptAnalizy } = await import('../copy-chain');
    const { instrukcjaFormatu } = await import('./format-library');
    expect(ZASADA_DOWODOW).toMatch(/reklama SPRZEDAJE/);expect(ZASADA_DOWODOW).toContain('Nieprzefiltrowana woda może wpływać na wypadanie włosów');
    expect(conceptSystem({ name: 'Ruvia' }, { report: '', avatar: '', offer: '', beliefs: '', facts: null } as any)).toContain(ZASADA_DOWODOW);
    expect(promptAnalizy({ product: { name: 'Filtr' }, brand: { name: 'Ruvia' }, facts: {}, ad: { id: 1 } as any, photos: 2 })).toContain(ZASADA_DOWODOW);
    expect(autoFixText(['Claim „Redukuje chlor” nie jest potwierdzony'], [])).toMatch(/NIE dopisuj zastrzeżeń/);
    expect(poprawkaZOcena('popraw', ['Claim niepotwierdzony'], [])).toMatch(/nie dopisuj zastrzeżeń/);
    expect(instrukcjaFormatu({ id: 'headline-ads', powod: 'p', warunki: 'w', zrodla: [] })).toContain('nigdy w tekstach reklamy');
  });
});

describe('twarda blokada zastrzeżeń na reklamie („bez obietnic leczenia”)', () => {
  it('łapie zastrzeżenia w tekstach kreacji, przepuszcza zdania sprzedażowe', () => {
    const zle = zastrzezeniaWTekstach({ slogan: 'Bolą Cię oczy? Ta lampka to nie leczenie.', copy_pl: { badge: 'Bez obietnic leczenia', cta: 'Poznaj lampkę i jej ograniczenia', benefits: ['Brak niezależnych testów tego modelu', 'Składane ramię'] },
      image_prompt: 'Headline "Lampka biurkowa: nie płać za same obietnice." top, render text exactly' });
    expect(zle).toEqual(expect.arrayContaining(['Bolą Cię oczy? Ta lampka to nie leczenie.', 'Bez obietnic leczenia', 'Poznaj lampkę i jej ograniczenia', 'Brak niezależnych testów tego modelu', 'Lampka biurkowa: nie płać za same obietnice.']));
    expect(zle).not.toContain('Składane ramię');
    expect(zastrzezeniaWTekstach({ slogan: 'Nieprzefiltrowana woda może wpływać na wypadanie włosów.', copy_pl: { benefits: ['Ograniczenie osadu z kamienia', 'Łatwy montaż na kranie'] }, image_prompt: '' })).toEqual([]);
  });
});
