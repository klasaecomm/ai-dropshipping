import { useState } from "react";
import { CopyPlus, Loader2 } from "lucide-react";
import { Button } from "./ui/button";
import { api, errorText, requestId } from "../lib/api";
import type { Product } from "../lib/types";
import { currentMarketIds, forCountries, startProblems, useMarketCount } from "../lib/market";
import { confirmGeneration, imagesTime, perCountry } from "../lib/generation";

const ASPECTS = ["9:16", "4:5", "1:1", "16:9"];
const stage = (p: Product, key: string) => (p.stages ?? []).find(s => s.key === key);
const done = (p: Product, key: string) => { const s = stage(p, key); return s?.status === "completed" ? s.result : s?.completed_result; };
/** Do kogo można przenieść wygląd: produkt z wybranym SKU AliExpress, aktualnym researchem i zatwierdzoną marką. */
export function canReceive(p: Product) {
  const brand = done(p, "brand");
  // Przy nieaktualnym researchu zlecenie i tak by stanęło („Najpierw odśwież research”).
  return done(p, "supplier")?.selected_product?.ready === true && !!done(p, "research") && !stage(p, "research")?.outdated && !!brand && (!brand.approval || brand.approval.status === "approved");
}

/**
 * „Zrób taką dla innego produktu” (udany wygląd kreacji jednego produktu przenosi się na inny). W wybranym produkcie powstaje kreacja w tym wyglądzie: jego zdjęcie SKU, jego logo
 * i nowe teksty z jego researchu.
 */
export function ForOtherProduct({ productId, assetId, aspect, compact = false }: { productId: string; assetId: string; aspect?: string | null; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [products, setProducts] = useState<Product[] | null>(null);
  const [target, setTarget] = useState("");
  const [count, setCount] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [started, setStarted] = useState<Product | null>(null);
  const markets = useMarketCount();
  const toggle = async () => {
    setOpen(o => !o); setError("");
    if (products) return;
    try { setProducts((await api<{ products: Product[] }>("/api/products")).products.filter(p => p.id !== productId && canReceive(p))); }
    catch (e) { setError(errorText(e)); }
  };
  const start = async () => {
    const chosen = products?.find(p => p.id === target);
    if (!chosen || busy) return;
    if (!(await confirmGeneration({ title: `Zrobić ${count === 1 ? "kreację" : `${count} kreacje`} dla „${chosen.name}”?`,
      creates: `${count === 1 ? "Nowa kreacja" : `${count} nowe kreacje`} w zakładce Własne produktu „${chosen.name}”: ten sam wygląd, jego zdjęcie SKU, logo i nowe teksty z jego researchu.`,
      keeps: "Ta kreacja zostaje bez zmian.", time: imagesTime(count), ...perCountry(currentMarketIds()), ok: count === 1 ? "Zrób kreację" : `Zrób ${count} kreacje` }))) return;
    setBusy(true); setError("");
    const own = { job: "concepts", source: "link", z_kreacji: { product_id: productId, asset_id: assetId }, count, aspect: ASPECTS.includes(String(aspect)) ? String(aspect) : "4:5", medium: "obraz", render: true, inspire: false };
    const key = `own:${chosen.id}:${JSON.stringify(own)}`;
    // Nowe kreacje innego produktu powstają dla każdego zaznaczonego kraju; kraj, dla którego nie ruszyły, pokazujemy wprost.
    try { const r = await api(`/api/products/${chosen.id}/stages/own/start`, { request_id: requestId(key), own }); sessionStorage.removeItem(key); setStarted(chosen); const problem = startProblems(r); if (problem) setError(problem); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return <div className="for-other-product">
    {compact
      ? <Button size="icon-sm" variant={open ? "soft" : "ghost"} title="Zrób taką dla innego produktu" aria-label="Zrób taką dla innego produktu" aria-expanded={open} onClick={() => void toggle()}><CopyPlus /></Button>
      : <Button size="sm" variant={open ? "soft" : "ghost"} onClick={() => void toggle()}>Zrób taką dla innego produktu</Button>}
    {open && <div className="own-panel">
      {!products && !error && <p className="text-sm text-muted-foreground"><Loader2 className="animate-spin inline" size={14} /> Wczytuję produkty…</p>}
      {products && !products.length && <p className="text-sm text-muted-foreground">Nie ma innego produktu z aktualnym researchem i zatwierdzoną marką.</p>}
      {products && products.length > 0 && <>
        <select aria-label="Dla którego produktu" value={target} onChange={e => { setTarget(e.target.value); setStarted(null); }}>
          <option value="">Wybierz produkt…</option>
          {products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <div className="own-pair">
          <select aria-label="Ile wersji" value={count} onChange={e => setCount(Number(e.target.value))}>{[1, 2, 3, 4, 5].map(i => <option key={i} value={i}>{i}</option>)}</select>
          <Button size="sm" disabled={busy || !target} onClick={() => void start()}>{busy && <Loader2 className="animate-spin" />}Zrób {count === 1 ? "kreację" : `${count} ${count < 5 ? "kreacje" : "kreacji"}`}{forCountries(markets)}</Button>
        </div>
        <p className="text-sm text-muted-foreground">Ten sam wygląd (układ, kolory, światło), ale produkt z AliExpress, logo i nowe teksty wybranego produktu.</p>
      </>}
      {started && <p className="text-sm" role="status">Ruszyło w „{started.name}”. <a href={`#/products/${started.id}/own`}>Zobacz w zakładce Własne</a></p>}
      {error && <p className="own-note" data-bad role="alert">{error}</p>}
    </div>}
  </div>;
}
