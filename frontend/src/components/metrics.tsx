import type { ReactNode } from "react";
/** Kafel liczby: etykieta zdaniem, wartość zwykłymi cyframi (tabelaryczne tylko w kolumnach tabel). */
export function Kpi({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="kpi">
      <span className="kpi-label">{label}</span>
      <strong className="kpi-value">{value}</strong>
      {hint && <span className="kpi-hint">{hint}</span>}
    </div>
  );
}
