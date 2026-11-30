// Przeglądarki budowy sklepu: polecenie mówi, CO zmierzyć i zrobić, a którą przeglądarką —
// skill środowiska przegladarki-agenta. Bez nazw narzędzi w poleceniu, żeby
// zmiana narzędzi w środowisku nie rozjechała polecenia (polecenie kazało mierzyć narzędziem,
// którego mogło nie być, i poprawki przestawały mierzyć).
import {describe, expect, it} from 'vitest';
import {STORE_EXPORT_SECTION} from './store-instructions';
import {STORE_VISUAL_BUILD_INSTRUCTION} from './store-visual-instructions';

describe('przeglądarki budowy sklepu', () => {
  it('odsyła do skilla środowiska i nie wpisuje nazw narzędzi', () => {
    for (const text of [STORE_VISUAL_BUILD_INSTRUCTION, STORE_EXPORT_SECTION]) {
      expect(text).toContain('przegladarki-agenta');
      expect(text).not.toMatch(/mcp__|Chrome DevTools MCP|resize_page|evaluate_script|emulate z mobile|performance_start_trace/);
    }
  });
  it('dalej wymaga tych samych pomiarów: telefon z dotykiem, desktop, animacje, płynność', () => {
    expect(STORE_VISUAL_BUILD_INSTRUCTION).toMatch(/telefon 390x844 z emulacją telefonu i dotyku/);
    expect(STORE_VISUAL_BUILD_INSTRUCTION).toMatch(/desktop 1440x900/);
    expect(STORE_VISUAL_BUILD_INSTRUCTION).toMatch(/document\.getAnimations\(\)/);
    expect(STORE_VISUAL_BUILD_INSTRUCTION).toMatch(/ślad wydajności[\s\S]*mediana klatki ≤ 17 ms/);
    expect(STORE_EXPORT_SECTION).toMatch(/390x844 z emulacją telefonu i dotyku, hover, scroll, trace wydajności/);
  });
});
