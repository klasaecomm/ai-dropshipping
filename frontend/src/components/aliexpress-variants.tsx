import {supplierMoney,type PlnCosts} from "../lib/supplier-money";
import { useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { Button } from "./ui/button";
import { api, errorText, fileUrl, thumbUrl } from "../lib/api";
import { FilterMenu, FilterOption, Fold } from "./common";
import { shortLabels, useProductColors, type ColorsView } from "./product-colors";
import { LOW_STOCK, otherVariantsInStock, variantStocks } from "../../../shared/offer-availability";

// Warianty oferty w jednym miejscu zamiast dwóch osobnych wyborów. Dwie różne rzeczy, jedna lista SKU tej oferty:
// • główny wariant — to, co sprawdzamy i pokazujemy: research, kreacje (domyślnie), zakup testowy; zmiana zleca sprawdzenie tego SKU
//   (sprzedawcy potrafią ustawić jako pierwszy sam dodatek albo część);
// • warianty w sklepie — kolory/wzory tego samego produktu, które klient wybiera w sklepie (backend/product-colors.ts proponuje
//   dostępne SKU różniące się tylko kolorem: ta sama reszta cech, ta sama ilość i rozmiar, cena ±10%, ze zdjęciem; operatorka
//   poprawia listę). Zestawy, części, inne rozmiary i wyprzedane zostają poza sklepem z powodem.
type Variant = { skuId: string; label?: string | null; skuAttr?: string | null; offerSalePrice?: unknown; currency?: string | null; imageUrl?: string | null; saleable?: boolean | null; stock?: number | null };
type Row = { sku_id: string; label: string; image: string | undefined; price: unknown; currency: string | null; available: boolean; main: boolean; suggested: boolean; selectable: boolean; reason: string | null; stock?: number | null };
const list = (value: unknown): any[] => (Array.isArray(value) ? value : []);

export function VariantsPanel({ productId, product, currentSku, costs, refresh, busy, onPick }: {
  productId: string; product: any; currentSku?: string | null; costs?: PlnCosts | null; refresh?: unknown; busy: boolean;
  /** Zmiana głównego wariantu: sprawdzenie tego SKU (z potwierdzeniem zlecenia). */ onPick: (skuId: string, label: string) => void;
}) {
  const { view, setView } = useProductColors(productId, refresh);
  const [draft, setDraft] = useState<string[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const offer: Variant[] = list(product?.variants).length ? list(product.variants) : list(product?.details?.variants);
  const assets = list(product?.assets);
  const archived = (url?: string | null) => {
    const asset = url ? assets.find((a: any) => [a.source_url, ...list(a.metadata?.source_urls)].includes(url)) : null;
    return asset ? fileUrl(`/api/assets/${asset.id}`) : url && /^https:\/\//.test(url) ? url : undefined;
  };
  // Lista serwera (z powodami i propozycją sklepu) albo — gdy serwer nie zna głównego SKU — same warianty oferty.
  const store = Array.isArray(view?.variants) && view.variants.length > 1 && Array.isArray(view.chosen);
  // Zdjęcie wariantu ze sklepu (pobrane z AliExpress przy zapisie listy) ma pierwszeństwo przed adresem z oferty.
  const stored = new Map(list(view?.colors).filter((c: any) => c.image_asset_id).map((c: any) => [String(c.sku_id), fileUrl(`/api/assets/${c.image_asset_id}`)]));
  const savedRows: Row[] = store ? (view as ColorsView).variants.map(v => ({ sku_id: v.sku_id, label: v.label || v.sku_id, image: stored.get(v.sku_id) ?? archived(v.image_url), price: v.price, currency: v.currency,
      available: v.selectable || v.main || v.reason !== "Niedostępny na AliExpress", main: v.main, suggested: v.suggested, selectable: v.selectable, reason: v.reason }))
    : offer.map(v => ({ sku_id: String(v.skuId), label: String(v.label ?? v.skuAttr ?? v.skuId), image: archived(v.imageUrl), price: v.offerSalePrice, currency: v.currency ?? null,
      available: v.saleable !== false && v.stock !== 0, main: String(v.skuId) === String(currentSku ?? ""), suggested: false, selectable: false, reason: null }));
  // Dostępność i sztuki z ostatniego sprawdzenia, nie z dnia wyboru dostawcy (stan z dnia wyboru bywa już nieaktualny).
  const fresh = new Map(variantStocks(product).map(v => [v.sku_id, v]));
  const rows: Row[] = savedRows.map(row => {
    const now = fresh.get(row.sku_id);
    return now ? { ...row, available: now.available, stock: now.stock, selectable: row.selectable && now.available, reason: now.available && row.reason === "Niedostępny na AliExpress" ? null : row.reason } : row;
  });
  const stockText = (row: Row) => !row.available || row.stock == null ? "" : `${row.stock < LOW_STOCK ? "mało: " : ""}${row.stock} szt.`;
  if (rows.length < 2) return null;
  const names = shortLabels(rows.map(r => r.label));
  const nameOf = (sku: string) => names[rows.findIndex(r => r.sku_id === sku)] ?? sku;
  const saved = store ? (view as ColorsView).chosen : [];
  const chosen = draft ?? saved;
  const changed = draft !== null && [...draft].sort().join() !== [...saved].sort().join();
  const main = rows.find(r => r.main) ?? rows.find(r => r.sku_id === String(currentSku ?? ""));
  const toggle = (row: Row) => { if (row.main || !row.selectable || saving) return; setDraft(chosen.includes(row.sku_id) ? chosen.filter(id => id !== row.sku_id) : [...chosen, row.sku_id]); };
  const save = async () => {
    setSaving(true); setError("");
    try { setView(await api<ColorsView>(`/api/products/${productId}/colors`, { sku_ids: chosen }, "PUT")); setDraft(null); }
    catch (e) { setError(errorText(e)); } finally { setSaving(false); }
  };
  // W siatce: główny i warianty w sklepie (albo proponowane); pozostałe SKU zwinięte z powodem, dlaczego nie idą do sklepu.
  // Podział według zapisanej listy — zaznaczany kafelek nie przeskakuje przed zapisem.
  const inGrid = (row: Row) => row.main || !store || row.suggested || saved.includes(row.sku_id);
  const tile = (row: Row) => {
    const index = rows.indexOf(row), on = row.main || chosen.includes(row.sku_id);
    return <article key={row.sku_id} className="variant-card" data-current={row.main || undefined} data-off={store && !on || undefined} aria-label={`Wariant ${names[index]}`}>
      {row.image ? <img src={thumbUrl(row.image, 320)} alt={names[index]} loading="lazy" /> : <div className="variant-noimg">Bez zdjęcia</div>}
      <strong title={row.label}>{names[index]}</strong>
      <span className="variant-price">{supplierMoney(row.price, row.currency, costs)}{!row.available ? " · niedostępny" : ""}</span>
      {stockText(row) && <small className={`variant-stock${row.stock! < LOW_STOCK ? " text-warning" : ""}`}>{stockText(row)}</small>}
      {row.main ? <span className="variant-role">Główny{store ? " · w sklepie" : ""}</span>
        : store && row.selectable ? <label className="variant-store"><input type="checkbox" checked={on} disabled={saving} onChange={() => toggle(row)} />W sklepie</label>
        : null}
      {!row.main && store && !on && row.reason && <small className="variant-reason">{row.reason}</small>}
    </article>;
  };
  const shown = rows.filter(inGrid), rest = rows.filter(row => !inGrid(row));
  const hint = [main ? `główny: ${nameOf(main.sku_id)}` : "", fresh.size ? `z towarem ${rows.filter(r => r.available).length} z ${rows.length}` : "", store ? `w sklepie ${chosen.length} z ${rows.length}${view?.source === "suggested" && !changed ? " (propozycja)" : ""}` : ""].filter(Boolean).join(" · ");
  return <Fold className="variant-panel" label="Warianty oferty" title="Warianty" count={rows.length} hint={hint} open={!!product?.part_warning || changed || otherVariantsInStock(product) > 0 || undefined}>
    <div className="variant-main-row">
      <span>Główny wariant</span>
      <FilterMenu label={main ? nameOf(main.sku_id) : "Wybierz"} disabled={busy} title="Do researchu, reklam i zakupu testowego. Zmiana zleca sprawdzenie tego wariantu.">
        {rows.map((row, i) => <FilterOption key={row.sku_id} multi={false} disabled={!row.available || row.main}
          option={{ key: row.sku_id, label: names[i], hint: [supplierMoney(row.price, row.currency, costs), !row.available ? "niedostępny" : stockText(row)].filter(Boolean).join(" · ") }}
          on={row.main} onClick={() => { if (!row.main && row.available) onPick(row.sku_id, names[i]); }} />)}
      </FilterMenu>
    </div>
    <div className="variant-grid">{shown.map(tile)}</div>
    {rest.length > 0 && <Fold className="variant-rest" title="Poza sklepem" count={rest.length} hint="zestawy, części, inne rozmiary, niedostępne">
      <div className="variant-grid">{rest.map(tile)}</div>
    </Fold>}
    {changed && <div className="variant-save">
      <Button size="sm" disabled={saving} onClick={() => void save()}>{saving ? <Loader2 className="animate-spin" /> : <Check />}Zapisz warianty w sklepie ({chosen.length})</Button>
      <Button size="sm" variant="ghost" disabled={saving} onClick={() => setDraft(null)}>Cofnij zmiany</Button>
    </div>}
    {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
  </Fold>;
}
