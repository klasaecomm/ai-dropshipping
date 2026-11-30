import { useCallback, useEffect, useState } from "react";
import { api, fileUrl, thumbUrl } from "../lib/api";
import { FilterMenu, FilterOption } from "./common";

// Warianty w sklepie: warianty tej samej oferty AliExpress różniące się
// tylko kolorem albo wzorem. Serwer proponuje listę, operator ją poprawia w zakładce AliExpress („Warianty”, aliexpress-variants.tsx);
// przy kreacji wybiera wariant albo mix wariantów.
export type ColorVariant = { sku_id: string; label: string; image_url: string | null; price: number | null; currency: string | null; stock: number | null; main: boolean; suggested: boolean; selectable: boolean; reason: string | null };
export type ProductColor = { sku_id: string; label: string; image_url: string | null; image_asset_id: string | null; price: number | null; currency: string | null; main: boolean };
export type ColorsView = { variants: ColorVariant[]; chosen: string[]; colors: ProductColor[]; source: "operator" | "suggested" | "none"; main_sku_id?: string | null };
/** Wybór koloru zlecenia kreacji: brak = kolor główny. */
export type CreativeColor = { sku_ids: string[] } | undefined;
export const MIX_MAX = 4;

const imageOf = (c: { image_asset_id?: string | null; image_url: string | null }) =>
  c.image_asset_id ? fileUrl(`/api/assets/${c.image_asset_id}`) : c.image_url && /^https:\/\//.test(c.image_url) ? c.image_url : undefined;
/** Etykiety AliExpress bez części wspólnej dla wszystkich wariantów („Red / China Mainland” → „Red”). */
export function shortLabels(labels: string[]): string[] {
  const parts = labels.map(l => l.split(" / ").map(p => p.trim()));
  const common = (p: string) => parts.length > 1 && parts.every(x => x.some(y => y.toLowerCase() === p.toLowerCase()));
  return parts.map((x, i) => x.filter(p => !common(p)).join(" / ") || labels[i]);
}

export function useProductColors(productId: string, refresh?: unknown) {
  const [view, setView] = useState<ColorsView | null>(null);
  const load = useCallback(async () => { try { setView(await api<ColorsView>(`/api/products/${productId}/colors`)); } catch { setView(null); } }, [productId]);
  useEffect(() => { void load(); }, [load, refresh]);
  return { view, setView, reload: load };
}

/**
 * Wariant produktu przy generowaniu: główny, inny wariant ze sklepu albo mix 2–4 wariantów (mix tylko dla zdjęć). Jeden przycisk
 * z listą jak filtry panelu; ta sama nazwa co w AliExpress.
 */
export function CreativeColorPicker({ productId, value, onChange, allowMix, disabled }: { productId: string; value: CreativeColor; onChange: (v: CreativeColor) => void; allowMix: boolean; disabled?: boolean }) {
  const { view } = useProductColors(productId);
  const colors = Array.isArray(view?.colors) ? view.colors : [];
  const mixing = (value?.sku_ids.length ?? 0) > 1;
  useEffect(() => { if (!allowMix && value && value.sku_ids.length > 1) onChange({ sku_ids: [value.sku_ids[0]] }); }, [allowMix, value, onChange]);
  if (colors.length < 2) return null;
  const main = colors.find(c => c.main) ?? colors[0];
  const names = shortLabels(colors.map(c => c.label));
  const picked = value?.sku_ids ?? [main.sku_id];
  const pick = (c: ProductColor) => {
    if (!mixing) return onChange(c.main ? undefined : { sku_ids: [c.sku_id] });
    const next = picked.includes(c.sku_id) ? picked.filter(id => id !== c.sku_id) : picked.length >= MIX_MAX ? picked : [...picked, c.sku_id];
    onChange({ sku_ids: next.length ? next : [main.sku_id] });
  };
  const setMix = (on: boolean) => onChange(on ? { sku_ids: [...new Set([picked[0], ...colors.map(c => c.sku_id)])].slice(0, 2) } : picked[0] === main.sku_id ? undefined : { sku_ids: [picked[0]] });
  const shown = picked.map(id => names[colors.findIndex(c => c.sku_id === id)]).filter(Boolean);
  const swatch = (c: ProductColor) => { const url = imageOf(c); return url ? <img className="color-swatch" src={thumbUrl(url, 96)} alt="" loading="lazy" /> : <span className="color-swatch" />; };
  return <div className="creative-colors" role="group" aria-label="Wariant produktu na kreacji">
    <FilterMenu label={<>{mixing ? "Warianty" : "Wariant"}: <b>{shown.join(", ")}</b></>} active={!!value} disabled={disabled} title="Wariant produktu na kreacji (z wariantów w sklepie)">
      {colors.map((c, i) => <FilterOption key={c.sku_id} multi={mixing} icon={swatch(c)} option={{ key: c.sku_id, label: `${names[i]}${c.main ? " · główny" : ""}` }} on={picked.includes(c.sku_id)} onClick={() => pick(c)} />)}
      {allowMix ? <FilterOption option={{ key: "mix", label: "Mix wariantów na jednej kreacji", hint: `2–${MIX_MAX} naraz` }} on={mixing} onClick={() => setMix(!mixing)} />
        : <p className="filter-menu-note">Film pokazuje jeden wariant.</p>}
    </FilterMenu>
  </div>;
}
