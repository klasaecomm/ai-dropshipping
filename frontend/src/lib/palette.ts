/** Najpierw kolory, które odróżniają markę. Baza (jsonb) zapisuje klucze palety od najkrótszych — tło, ciemny i tekst
 * wychodziły na początek, więc kropki każdej marki wyglądały tak samo. Nieznane role na końcu. */
export const PALETTE_ORDER = ["primary", "secondary", "accent", "dark", "bg", "light", "text"];
const rank = (role: string) => { const i = PALETTE_ORDER.indexOf(role); return i < 0 ? PALETTE_ORDER.length : i; };
export const paletteColors = (palette: Record<string, string> | undefined) =>
  Object.entries(palette ?? {}).sort(([a], [b]) => rank(a) - rank(b));
