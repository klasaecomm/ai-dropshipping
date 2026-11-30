/**
 * Komunikaty panelu bez wewnętrznych dopisków o pochodzeniu decyzji, np. „… bez potwierdzania (Imię RRRR-MM-DD) …”.
 * W panelu zostaje sam fakt. Usuwa wyłącznie nawias z imieniem autora decyzji i datą; imiona w danych (sprzedawca, marka,
 * klient) zostają.
 */
const INTERNAL_NOTE = /\s*\((?:decyzja |zasada )?(?:[A-ZĄĆĘŁŃÓŚŹŻ][a-ząćęłńóśźż]+|operatork[ai])(?: i [A-ZĄĆĘŁŃÓŚŹŻ][a-ząćęłńóśźż]+)? \d{4}-\d{2}-\d{2}(?:\.\d+)?\)/g;

export const withoutInternalNote = (value: string) => value.replace(INTERNAL_NOTE, '');
