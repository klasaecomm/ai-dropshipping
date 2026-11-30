import { useEffect, useRef } from "react";
import { DATA_CHANGED } from "./api";

/**
 * Odpytywanie ekranu: od razu po wejściu, potem `ms` po zakończeniu poprzedniego odczytu — bez
 * nakładania się zapytań — i tylko na widocznej karcie przeglądarki (po powrocie do karty od razu). `ms` null wyłącza
 * odpytywanie; zmiana `ms` (np. szybciej, gdy coś się generuje) tylko przestawia rytm, a zmiana `key` czyta od nowa.
 * Zapis w panelu (DATA_CHANGED z lib/api.ts) czyta od razu; odczyt, który trwał w chwili zapisu, dostaje jeszcze jeden po sobie.
 * Odczyty po zapisach są najwyżej co CHANGE_GAP ms, więc nawet seria zapisów nie zamieni ekranu w ciągłe odpytywanie.
 */
const CHANGE_GAP = 2000;
export function usePolling(load: () => unknown, ms: number | null, key: unknown = null) {
  const latest = useRef(load);
  latest.current = load;
  const pace = useRef(ms);
  pace.current = ms;
  const kick = useRef<() => void>(() => {});
  useEffect(() => {
    let disposed = false, busy = false, again = false, lastChange = -Infinity, timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => { clearTimeout(timer); if (!disposed && pace.current != null) timer = setTimeout(() => void tick(), pace.current); };
    const tick = async () => {
      if (disposed || busy) return;
      if (typeof document !== "undefined" && document.hidden) return schedule();
      busy = true; again = false;
      try { await latest.current(); } catch { /* błąd pokazuje sam ekran */ } finally { busy = false; }
      if (again) return changed();
      schedule();
    };
    kick.current = schedule;
    const visible = () => { if (!document.hidden) { clearTimeout(timer); void tick(); } };
    // Zapis w trakcie odczytu: ten odczyt mógł zacząć się przed zapisem, więc po nim od razu kolejny.
    const changed = () => {
      if (pace.current == null || disposed) return;
      if (busy) { again = true; return; }
      clearTimeout(timer);
      timer = setTimeout(() => { lastChange = Date.now(); void tick(); }, Math.max(0, lastChange + CHANGE_GAP - Date.now()));
    };
    if (pace.current != null) void tick();
    document.addEventListener("visibilitychange", visible);
    window.addEventListener(DATA_CHANGED, changed);
    return () => { disposed = true; clearTimeout(timer); document.removeEventListener("visibilitychange", visible); window.removeEventListener(DATA_CHANGED, changed); };
  }, [key, ms == null]); // eslint-disable-line react-hooks/exhaustive-deps
  // Inny rytm (np. koniec pracy w tle) obowiązuje od następnego odczytu.
  useEffect(() => { kick.current(); }, [ms]);
}
