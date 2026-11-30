// PRZYJĘCIE WYNIKU ZLECENIA DOKŁADNIE RAZ (kontrakt flota-work/1).
//
// Usługa zleceń oddaje wynik zlecenia ze stałym `work_result_id` — ten sam przy każdym odczycie, po restarcie
// usługi i po zgubionej odpowiedzi. Aplikacja zapisuje taki wynik do SWOJEJ bazy raz: paragon
// (`flota_przyjecia`) i zapis biznesowy idą w JEDNEJ transakcji wołającego, więc albo są oba, albo
// żadnego. Paragon wiąże identyfikator wyniku z:
//   - właścicielem (kto zlecił, np. operacja trwała albo skan marek),
//   - celem biznesowym (który rekord dostaje wynik),
//   - wymaganą rewizją celu (CAS: stan rekordu, przy którym wynik wolno przyjąć),
//   - skrótem treści (SHA-256 przyjmowanego ładunku).
// Ten sam wynik drugi raz (retry, drugi worker, utracone potwierdzenie, restart) → `powtorka`, bez
// drugiego zapisu. Ten sam identyfikator pod innym celem albo z inną treścią → odmowa: wynik A nie
// zostanie przyjęty jako B. Cel zmieniony od zlecenia (nowsza praca, decyzja operatorki) → zapis
// biznesowy nie przechodzi (`nieaktualne`), paragon to zapamiętuje i stary wynik nie nadpisze nowszych
// danych także przy kolejnych odczytach.
//
// Zlecenia sprzed przejścia (/v1, bez `work_result_id`) nie dostają wymyślonego identyfikatora: idą
// drogą `bez_paragonu` — sam zapis biznesowy z jego dotychczasowym warunkiem.
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";

export type Przyjecie = {
  /** `result.work_result_id` zlecenia; null = zlecenie /v1 sprzed przejścia. */
  wynikId: string | null;
  /** Uchwyt zlecenia (`work:<id>` albo `zapytanie:<klucz>`). */
  praca: string;
  wlasciciel: string;
  cel: string;
  /** Rewizja celu, przy której wynik wolno przyjąć (np. uchwyt bieżącej próby, `skan_at`). */
  rewizja: string;
  ladunek: unknown;
};
export type WynikPrzyjecia = "przyjete" | "powtorka" | "nieaktualne" | "bez_paragonu";

export class BladPrzyjecia extends Error {
  constructor(
    message: string,
    readonly szczegoly: Record<string, unknown>,
  ) {
    super(message);
    this.name = "BladPrzyjecia";
  }
}

function stabilny(value: unknown): string {
  if (value === undefined) return "null";
  if (Array.isArray(value)) return `[${value.map(stabilny).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.entries(value)
      .filter(([, v]) => v !== undefined)
      // Porządek kodów znaków, nie locale: ten sam ładunek ma ten sam skrót w każdym procesie.
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${stabilny(v)}`)
      .join(",")}}`;
  return JSON.stringify(value);
}
export const skrotLadunku = (ladunek: unknown) =>
  createHash("sha256")
    .update(typeof ladunek === "string" ? ladunek : stabilny(ladunek))
    .digest("hex");

/**
 * Wołać WEWNĄTRZ transakcji (`db` po BEGIN). `zapisz` wykonuje zapis biznesowy z warunkiem rewizji
 * i zwraca, czy rekord był w wymaganym stanie (np. `rowCount > 0`).
 */
export async function przyjmijWynik(
  db: PoolClient,
  p: Przyjecie,
  zapisz: (db: PoolClient) => Promise<boolean>,
): Promise<WynikPrzyjecia> {
  if (!p.wynikId) return (await zapisz(db)) ? "bez_paragonu" : "nieaktualne";
  const skrot = skrotLadunku(p.ladunek);
  // Pierwszy wstawiający wygrywa; równoległy duplikat czeka tu na jego COMMIT i widzi gotowy paragon.
  const nowy = await db.query(
    `INSERT INTO flota_przyjecia(work_result_id,praca,wlasciciel,cel,rewizja,ladunek_sha256,wynik)
     VALUES($1,$2,$3,$4,$5,$6,'w_toku') ON CONFLICT (work_result_id) DO NOTHING RETURNING work_result_id`,
    [p.wynikId, p.praca, p.wlasciciel, p.cel, p.rewizja, skrot],
  );
  if (!nowy.rowCount) {
    const { rows } = await db.query<{ cel: string; ladunek_sha256: string; wynik: string }>(
      "SELECT cel,ladunek_sha256,wynik FROM flota_przyjecia WHERE work_result_id=$1",
      [p.wynikId],
    );
    const byl = rows[0];
    if (!byl || byl.cel !== p.cel || byl.ladunek_sha256 !== skrot)
      throw new BladPrzyjecia(
        "Wynik zlecenia Floty był już przyjęty dla innego celu albo z inną treścią — odmowa zapisu.",
        { work_result_id: p.wynikId, cel: p.cel, cel_paragonu: byl?.cel ?? null },
      );
    return byl.wynik === "nieaktualne" ? "nieaktualne" : "powtorka";
  }
  const zapisano = await zapisz(db);
  await db.query("UPDATE flota_przyjecia SET wynik=$2 WHERE work_result_id=$1", [
    p.wynikId,
    zapisano ? "przyjete" : "nieaktualne",
  ]);
  return zapisano ? "przyjete" : "nieaktualne";
}
