import { useState } from "react";
import { FilterMenu, FilterOption } from "./common";

// Filtr „Produkt” na stronach Kampanie, Sprzedaż i Poczta: ten sam
// przycisk z listą co filtry Produktów, wybór jednego (kółko) z liczbą przy opcji. Wybór zostaje w tej karcie (sessionStorage), jak filtry Produktów.
export type ProductOption = { id: string; name: string; count?: number };

/** Zapamiętany wybór produktu (pusty = wszystkie). */
export function useProductFilter(key: string) {
  const [value, setValue] = useState(() => { try { return sessionStorage.getItem(key) ?? ""; } catch { return ""; } });
  const choose = (id: string) => { setValue(id); try { sessionStorage.setItem(key, id); } catch { /* bez zapamiętania */ } };
  return [value, choose] as const;
}

export function ProductFilter({ products, value, total, onChange }: { products: ProductOption[]; value: string; total?: number; onChange: (id: string) => void }) {
  const chosen = products.find((p) => p.id === value);
  return (
    <FilterMenu label={<span className="filter-menu-text">{chosen ? `Produkt: ${chosen.name}` : "Produkt"}</span>} active={!!chosen}>
      <FilterOption multi={false} on={!chosen} count={total} onClick={() => onChange("")} option={{ key: "", label: "Wszystkie" }} />
      {products.map((p) => <FilterOption key={p.id} multi={false} on={p.id === chosen?.id} count={p.count} onClick={() => onChange(p.id)} option={{ key: p.id, label: p.name }} />)}
    </FilterMenu>
  );
}
