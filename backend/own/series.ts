// Serie kreacji i KPI sprzedażowe — logika 1:1 z głównego panelu.
// Różnica panelu ai: wyniki reklam z Meta wpisuje operatorka przy kreacji (panel ai nie ma dostępu
// do wymiany Meta), więc ocena zawsze dotyczy wskazanej kreacji, bez zgadywania po nazwie reklamy.

export type Kpi = { max_cpa: number | null; min_roas: number | null; min_zakupy: number; min_dni: number; waluta: string; zapas: number };
export type Wynik = {
  id: string; creative_id: string | null; numer?: number | null; nazwa: string; okno_od: string; okno_do: string; waluta: string;
  wydatek: number | null; zakupy: number | null; przychod: number | null; dni: number | null;
};
export const DOMYSLNE_KPI: Kpi = { max_cpa: null, min_roas: null, min_zakupy: 5, min_dni: 3, waluta: 'PLN', zapas: 5 };

const num = (x: unknown) => (x === null || x === undefined || x === '' ? null : Number(x));
const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/** Czy wynik reklamy osiąga KPI: koszt zakupu i ROAS w walucie KPI, z danych nie starszych niż 2 dni. */
export function ocenWynik(w: Wynik, k: Kpi | null, dzis = new Date().toISOString().slice(0, 10)) {
  const spend = num(w.wydatek), sales = num(w.zakupy), revenue = num(w.przychod), days = num(w.dni);
  const cpa = finite(spend) && finite(sales) && sales > 0 ? spend / sales : null;
  const roas = finite(spend) && spend > 0 && finite(revenue) ? revenue / spend : null;
  const recent = (Date.parse(dzis) - Date.parse(String(w.okno_do).slice(0, 10))) / 86400000;
  let powod = '';
  if (!k || (k.max_cpa == null && k.min_roas == null)) powod = 'Ustaw docelowy koszt zakupu lub ROAS.';
  else if (!w.waluta || w.waluta !== k.waluta) powod = 'Brak zgodnej waluty wyników i KPI.';
  else if (!(recent >= 0 && recent <= 2)) powod = 'Wyniki są starsze niż 2 dni — wpisz aktualne.';
  else if (!finite(spend) || spend <= 0 || !finite(sales) || sales < k.min_zakupy || !finite(days) || days < k.min_dni) powod = 'Za mało danych sprzedażowych.';
  else if (k.max_cpa != null && (cpa == null || cpa > Number(k.max_cpa))) powod = 'Koszt zakupu nie osiąga KPI.';
  else if (k.min_roas != null && (roas == null || roas < Number(k.min_roas))) powod = 'ROAS nie osiąga KPI lub brak przychodu.';
  return { ...w, wydatek: spend, zakupy: sales, przychod: revenue, dni: days, cpa, roas, spelnia: !powod,
    powod: powod || 'Osiąga ustalone KPI sprzedażowe. Powód skuteczności pozostaje hipotezą.' };
}

export const TRYBY_SERII = ['odwzorowanie', 'wariacje', 'nowe'] as const;
export type TrybSerii = (typeof TRYBY_SERII)[number];
/** Warunki rodzaju serii jak w głównym panelu. */
export function sprawdzTryb(tryb: TrybSerii, wzorce: number, parent: boolean) {
  if (tryb === 'odwzorowanie' && !wzorce) throw Error('Najpierw wybierz reklamę marki źródłowej. Brak wzorca nie uruchamia pomysłów od zera.');
  if (tryb === 'wariacje' && !parent) throw Error('Wybierz kreację, którą rozwijamy.');
}
export function sprawdzKpi(k: any): Kpi {
  const ints = [k?.min_zakupy, k?.min_dni, k?.zapas];
  if (!ints.every(x => Number.isInteger(x) && x > 0 && x <= 1000) || ![k?.max_cpa, k?.min_roas].every(x => x === null || (typeof x === 'number' && Number.isFinite(x) && x > 0)) || !/^[A-Z]{3}$/.test(String(k?.waluta ?? '')))
    throw Error('Nieprawidłowe progi KPI.');
  return { max_cpa: k.max_cpa, min_roas: k.min_roas, min_zakupy: k.min_zakupy, min_dni: k.min_dni, waluta: k.waluta, zapas: k.zapas };
}
